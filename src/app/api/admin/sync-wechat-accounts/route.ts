import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/storage/database/supabase-client';

interface WeChatSearchResult {
  fakeid: string;
  nickname: string;
  alias: string;
  round_head_img: string;
  service_type: number;
  signature: string;
  verify_status: number;
}

/**
 * 根据公众号名称搜索微信并补充到数据库
 * POST /api/admin/sync-wechat-accounts
 * Body: { count?: number } - 处理数量，默认 50
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const count = body.count || 50;

    // 1. 获取一个有效账号
    const { data: account, error: accountError } = await supabase
      .from('accounts')
      .select('*')
      .eq('is_valid', true)
      .order('last_used_at', { ascending: false })
      .limit(1)
      .single();

    if (accountError || !account) {
      return NextResponse.json({ 
        success: false, 
        error: '没有可用的微信账号' 
      }, { status: 400 });
    }

    // 2. 获取需要补充的公众号（dajiala_ 开头的）
    const { data: dajialaAccounts, error: fetchError } = await supabase
      .from('official_accounts')
      .select('fakeid, nickname')
      .like('fakeid', 'dajiala_%')
      .order('nickname')
      .limit(count);

    if (fetchError || !dajialaAccounts?.length) {
      return NextResponse.json({ 
        success: true, 
        message: '没有需要处理的公众号',
        processed: 0
      });
    }

    // 3. 逐个搜索并补充
    const results = {
      total: dajialaAccounts.length,
      searched: 0,
      found: 0,
      updated: 0,
      newAdded: 0,
      errors: [] as string[]
    };

    for (const daAccount of dajialaAccounts) {
      try {
        results.searched++;
        
        // 调用微信搜索接口
        const searchUrl = new URL('https://mp.weixin.qq.com/cgi-bin/searchbiz');
        searchUrl.searchParams.set('action', 'search_biz');
        searchUrl.searchParams.set('query', daAccount.nickname);
        searchUrl.searchParams.set('begin', '0');
        searchUrl.searchParams.set('count', '10');
        searchUrl.searchParams.set('token', account.token);
        searchUrl.searchParams.set('fingerprint', account.fingerprint || '');

        const response = await fetch(searchUrl.toString(), {
          headers: {
            'Cookie': account.cookie,
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36'
          }
        });

        const responseText = await response.text();
        let data;
        try {
          data = JSON.parse(responseText);
        } catch {
          // 如果响应包含 ret 字段，尝试提取
          if (responseText.includes('ret')) {
            const retMatch = responseText.match(/"ret"\s*:\s*(\d+)/);
            const msgMatch = responseText.match(/"err_msg"\s*:\s*"([^"]+)"/);
            results.errors.push(`${daAccount.nickname}: 微信返回 ret=${retMatch?.[1] || 'unknown'}, msg=${msgMatch?.[1] || 'unknown'}, response=${responseText.substring(0, 100)}`);
          } else {
            results.errors.push(`${daAccount.nickname}: 响应解析失败 (status=${response.status}) ${responseText.substring(0, 200)}`);
          }
          continue;
        }
        
        // 检查返回结果
        if (data.ret !== undefined && data.ret !== 0) {
          results.errors.push(`${daAccount.nickname}: 微信返回错误 ${JSON.stringify({ret: data.ret, msg: data.msg, err_msg: data.err_msg})}`);
          continue;
        }
        
        // 如果没有 list 字段，可能是空结果或其他错误
        if (!data.list) {
          // 检查是否有 base_resp
          if (data.base_resp && data.base_resp.ret !== 0) {
            results.errors.push(`${daAccount.nickname}: ${data.base_resp.err_msg || '搜索失败'}`);
          } else if (data.list && data.list.length === 0) {
            results.errors.push(`${daAccount.nickname}: 未找到匹配的公众号`);
          } else {
            results.errors.push(`${daAccount.nickname}: 响应格式异常 ${JSON.stringify(data).substring(0, 100)}`);
          }
          continue;
        }

        const foundAccounts: WeChatSearchResult[] = data.list || [];
        
        if (foundAccounts.length === 0) {
          results.errors.push(`${daAccount.nickname}: 未找到匹配的公众号`);
          continue;
        }

        results.found++;

        // 保存所有找到的公众号
        for (const wechatAccount of foundAccounts) {
          try {
            // 检查是否已存在
            const { data: existing } = await supabase
              .from('official_accounts')
              .select('fakeid')
              .eq('fakeid', wechatAccount.fakeid)
              .single();

            if (existing) {
              // 更新现有记录
              await supabase
                .from('official_accounts')
                .update({
                  nickname: wechatAccount.nickname,
                  alias: wechatAccount.alias || null,
                  round_head_img: wechatAccount.round_head_img || null,
                  service_type: wechatAccount.service_type,
                  signature: wechatAccount.signature || null,
                  verify_status: wechatAccount.verify_status,
                  account_id: account.id,
                  last_synced_at: new Date().toISOString()
                })
                .eq('fakeid', wechatAccount.fakeid);
              
              results.updated++;
            } else {
              // 新增公众号
              await supabase
                .from('official_accounts')
                .insert({
                  fakeid: wechatAccount.fakeid,
                  nickname: wechatAccount.nickname,
                  alias: wechatAccount.alias || null,
                  round_head_img: wechatAccount.round_head_img || null,
                  service_type: wechatAccount.service_type,
                  signature: wechatAccount.signature || null,
                  verify_status: wechatAccount.verify_status,
                  account_id: account.id,
                  last_synced_at: new Date().toISOString()
                });
              
              results.newAdded++;
            }
          } catch (insertError) {
            console.error(`保存公众号 ${wechatAccount.nickname} 失败:`, insertError);
          }
        }

        // 如果找到匹配的，更新原 dajiala_ 记录的文章关联
        // 找最匹配的（名称完全一致）
        const exactMatch = foundAccounts.find(a => a.nickname === daAccount.nickname);
        if (exactMatch) {
          // 将原 dajiala_ 账号下的文章迁移到新账号
          const { data: articles } = await supabase
            .from('articles')
            .select('id')
            .eq('fakeid', daAccount.fakeid);

          if (articles && articles.length > 0) {
            // 更新文章的 fakeid
            await supabase
              .from('articles')
              .update({ fakeid: exactMatch.fakeid })
              .eq('fakeid', daAccount.fakeid);

            // 更新新账号的文章计数
            await supabase
              .from('official_accounts')
              .update({
                synced_article_count: articles.length,
                wechat_article_count: articles.length
              })
              .eq('fakeid', exactMatch.fakeid);
          }

          // 删除旧的 dajiala_ 记录（无论是否有文章）
          await supabase
            .from('official_accounts')
            .delete()
            .eq('fakeid', daAccount.fakeid);
        }

        // 延迟避免频率限制
        await new Promise(resolve => setTimeout(resolve, 1000 + Math.random() * 2000));

      } catch (error) {
        results.errors.push(`${daAccount.nickname}: ${error instanceof Error ? error.message : '未知错误'}`);
      }
    }

    // 更新账号最后使用时间
    await supabase
      .from('accounts')
      .update({ last_used_at: new Date().toISOString() })
      .eq('id', account.id);

    return NextResponse.json({
      success: true,
      results,
      message: `处理完成: 搜索 ${results.searched} 个，找到 ${results.found} 个，更新 ${results.updated} 个，新增 ${results.newAdded} 个`
    });

  } catch (error) {
    console.error('Sync wechat accounts error:', error);
    return NextResponse.json({ 
      success: false, 
      error: error instanceof Error ? error.message : '同步失败' 
    }, { status: 500 });
  }
}
