import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';

const BASE_DELAY = 3000; // 基础延迟 3 秒

export async function GET() {
  const client = getSupabaseClient();
  
  try {
    // 统计 dajiala_xxx 公众号状态
    const { data: accounts } = await client
      .from('official_accounts')
      .select('fakeid, nickname, dajiala_id')
      .like('fakeid', 'dajiala_%');
    
    const total = accounts?.length || 0;
    
    // 统计有文章的
    const fakeids = (accounts || []).map(a => a.fakeid);
    const { data: articlesStats } = await client
      .from('articles')
      .select('fakeid')
      .in('fakeid', fakeids);
    
    const fakeidsWithArticles = new Set((articlesStats || []).map(a => a.fakeid));
    const hasArticles = accounts?.filter(a => fakeidsWithArticles.has(a.fakeid)).length || 0;
    const noArticles = total - hasArticles;
    
    return NextResponse.json({
      success: true,
      total,
      hasArticles,
      noArticles,
      message: `共 ${total} 个第三方公众号，${hasArticles} 个有文章，${noArticles} 个无文章`
    });
  } catch (error) {
    return NextResponse.json({ 
      success: false, 
      error: error instanceof Error ? error.message : 'Unknown error' 
    }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const client = getSupabaseClient();
  const body = await request.json().catch(() => ({}));
  const limit = body.limit || 20; // 每次处理数量
  const keyword = body.keyword; // 可选：指定关键词搜索
  
  const logs: string[] = [];
  const log = (msg: string) => {
    const formatted = `[${new Date().toISOString().split('T')[1].slice(0, 8)}] ${msg}`;
    logs.push(formatted);
    console.log(formatted);
  };
  
  try {
    // 获取有效的微信账号
    const { data: accountConfig } = await client
      .from('accounts')
      .select('*')
      .eq('is_valid', true)
      .order('last_used_at', { ascending: false })
      .limit(1)
      .single();
    
    if (!accountConfig) {
      return NextResponse.json({ 
        success: false, 
        error: '没有可用的微信账号',
        logs 
      }, { status: 400 });
    }
    
    let keywordsToSearch: { nickname: string; fakeid: string; dajiala_id: number | null }[] = [];
    
    if (keyword) {
      // 如果指定了关键词，直接搜索
      keywordsToSearch = [{ nickname: keyword, fakeid: '', dajiala_id: null }];
      log(`使用指定关键词: "${keyword}"`);
    } else {
      // 获取 dajiala_xxx 公众号列表
      const { data: dajialaAccounts } = await client
        .from('official_accounts')
        .select('fakeid, nickname, dajiala_id')
        .like('fakeid', 'dajiala_%')
        .order('last_synced_at', { ascending: true }) // 优先处理未同步的
        .limit(limit);
      
      if (!dajialaAccounts || dajialaAccounts.length === 0) {
        return NextResponse.json({
          success: true,
          message: '没有需要处理的 dajiala 公众号',
          processed: 0,
          logs
        });
      }
      
      keywordsToSearch = dajialaAccounts.map(a => ({
        nickname: a.nickname,
        fakeid: a.fakeid,
        dajiala_id: a.dajiala_id
      }));
      
      log(`获取到 ${keywordsToSearch.length} 个 dajiala 公众号待处理`);
    }
    
    let successCount = 0;
    let failCount = 0;
    let updatedCount = 0;
    let extraSavedCount = 0; // 额外保存的公众号数量
    const results: any[] = [];
    
    // 逐个搜索
    for (const item of keywordsToSearch) {
      try {
        log(`搜索: "${item.nickname}" (原fakeid: ${item.fakeid})`);
        
        // 调用微信搜索 API
        const url = new URL('https://mp.weixin.qq.com/cgi-bin/searchbiz');
        url.searchParams.set('action', 'search_biz');
        url.searchParams.set('begin', '0');
        url.searchParams.set('count', '10');
        url.searchParams.set('query', item.nickname);
        url.searchParams.set('token', accountConfig.token);
        url.searchParams.set('fingerprint', accountConfig.fingerprint || '');
        url.searchParams.set('lang', 'zh_CN');
        url.searchParams.set('f', 'json');
        url.searchParams.set('ajax', '1');

        const response = await fetch(url.toString(), {
          method: 'GET',
          headers: {
            'Accept': '*/*',
            'Cookie': accountConfig.cookie,
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
            'X-Requested-With': 'XMLHttpRequest',
          },
          signal: AbortSignal.timeout(15000),
        });

        const data = await response.json();

        // 检查账号是否失效
        if (data.base_resp?.ret === 200003) {
          await client
            .from('accounts')
            .update({ is_valid: false })
            .eq('id', accountConfig.id);
          
          return NextResponse.json({ 
            success: false, 
            error: '微信账号已失效',
            processed: successCount + failCount,
            logs 
          }, { status: 400 });
        }

        const list = data.list || [];
        
        if (list.length === 0) {
          log(`  未找到公众号`);
          failCount++;
          results.push({
            nickname: item.nickname,
            oldFakeid: item.fakeid,
            newFakeid: null,
            status: 'not_found'
          });
          await sleep(BASE_DELAY);
          continue;
        }
        
        // 尝试精确匹配
        const exactMatch = list.find((acc: any) => acc.nickname === item.nickname);
        const matchedItem = exactMatch || list[0];
        
        const newFakeid = matchedItem.fakeid;
        
        log(`  找到: ${matchedItem.nickname} (${newFakeid})${exactMatch ? ' [精确匹配]' : ' [首个结果]'}`);
        
        // 保存所有搜索结果到数据库
        let savedCount = 0;
        for (const acc of list) {
          try {
            const accData = {
              fakeid: acc.fakeid,
              nickname: acc.nickname,
              alias: acc.alias || '',
              round_head_img: acc.round_head_img,
              service_type: acc.service_type,
              signature: acc.signature,
              verify_status: acc.verify_status,
              account_id: accountConfig.id,
              last_synced_at: new Date().toISOString(),
            };
            
            // 检查是否已存在
            const { data: existingAcc } = await client
              .from('official_accounts')
              .select('fakeid, nickname')
              .eq('fakeid', acc.fakeid)
              .limit(1);
            
            if (existingAcc && existingAcc.length > 0) {
              // 更新
              await client
                .from('official_accounts')
                .update(accData)
                .eq('fakeid', acc.fakeid);
            } else {
              // 新增
              await client
                .from('official_accounts')
                .insert(accData);
              savedCount++;
            }
          } catch (e) {
            // 忽略单个保存错误
          }
        }
        if (savedCount > 0) {
          extraSavedCount += savedCount;
          log(`  额外保存 ${savedCount} 个新公众号`);
        }
        
        // 如果是 dajiala_ 公众号，需要更新 fakeid
        if (item.fakeid && item.fakeid.startsWith('dajiala_')) {
          // 检查新 fakeid 是否已存在
          const { data: existingAccount } = await client
            .from('official_accounts')
            .select('fakeid, nickname')
            .eq('fakeid', newFakeid)
            .limit(1);
          
          if (existingAccount && existingAccount.length > 0) {
            // 新 fakeid 已存在，合并数据
            log(`  合并: 新fakeid已存在 (${existingAccount[0].nickname})`);
            
            // 更新文章表的 fakeid
            await client
              .from('articles')
              .update({ fakeid: newFakeid })
              .eq('fakeid', item.fakeid);
            
            // 删除旧的 dajiala_ 记录
            await client
              .from('official_accounts')
              .delete()
              .eq('fakeid', item.fakeid);
            
            // 更新已存在记录的同步时间
            await client
              .from('official_accounts')
              .update({
                last_synced_at: new Date().toISOString(),
                account_id: accountConfig.id,
              })
              .eq('fakeid', newFakeid);
            
          } else {
            // 新 fakeid 不存在，直接更新
            log(`  更新 fakeid: ${item.fakeid} -> ${newFakeid}`);
            
            await client
              .from('official_accounts')
              .update({
                fakeid: newFakeid,
                round_head_img: matchedItem.round_head_img,
                service_type: matchedItem.service_type,
                signature: matchedItem.signature,
                verify_status: matchedItem.verify_status,
                alias: matchedItem.alias,
                account_id: accountConfig.id,
                last_synced_at: new Date().toISOString(),
              })
              .eq('fakeid', item.fakeid);
            
            // 更新文章表的 fakeid
            await client
              .from('articles')
              .update({ fakeid: newFakeid })
              .eq('fakeid', item.fakeid);
          }
          
          updatedCount++;
        } else {
          // 普通搜索，保存/更新公众号
          const accountData = {
            fakeid: newFakeid,
            nickname: matchedItem.nickname,
            alias: matchedItem.alias || '',
            round_head_img: matchedItem.round_head_img,
            service_type: matchedItem.service_type,
            signature: matchedItem.signature,
            verify_status: matchedItem.verify_status,
            account_id: accountConfig.id,
            last_synced_at: new Date().toISOString(),
          };
          
          await client
            .from('official_accounts')
            .upsert(accountData, { onConflict: 'fakeid' });
        }
        
        successCount++;
        results.push({
          nickname: matchedItem.nickname,
          oldFakeid: item.fakeid,
          newFakeid: newFakeid,
          isExactMatch: !!exactMatch,
          status: 'success'
        });
        
        // 延迟
        await sleep(BASE_DELAY + Math.random() * 1000);
        
      } catch (err) {
        failCount++;
        const errMsg = err instanceof Error ? err.message : String(err);
        log(`  失败: ${errMsg}`);
        results.push({
          nickname: item.nickname,
          oldFakeid: item.fakeid,
          error: errMsg,
          status: 'error'
        });
        
        // 频率控制时等待更长时间
        if (errMsg.includes('freq') || errMsg.includes('FREQ') || errMsg.includes('timeout')) {
          log('  等待 10 秒后继续...');
          await sleep(10000);
        }
      }
    }
    
    // 更新账号使用时间
    await client
      .from('accounts')
      .update({ last_used_at: new Date().toISOString() })
      .eq('id', accountConfig.id);

    return NextResponse.json({
      success: true,
      processed: keywordsToSearch.length,
      successCount,
      failCount,
      updatedCount,
      extraSavedCount,
      results,
      logs,
    });

  } catch (error) {
    return NextResponse.json({ 
      success: false, 
      error: error instanceof Error ? error.message : 'Unknown error',
      logs
    }, { status: 500 });
  }
}

function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
