import { NextResponse } from 'next/server';
import { supabase } from '@/storage/database/supabase-client';

/**
 * 批量保存大家拉公众号数据
 * 自动检测并保存所有可用字段
 */
export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { accounts } = body;

    if (!accounts || !Array.isArray(accounts)) {
      return NextResponse.json({ error: 'accounts 数组必填' }, { status: 400 });
    }

    let saved = 0;
    let updated = 0;
    let skipped = 0;
    const errors: string[] = [];

    for (const item of accounts) {
      try {
        // biz 是微信 fakeid，是唯一标识
        const fakeid = item.biz || item.fakeid;
        if (!fakeid) {
          skipped++;
          continue;
        }

        // 检查是否存在
        const { data: existing } = await supabase
          .from('official_accounts')
          .select('fakeid')
          .eq('fakeid', fakeid)
          .maybeSingle();

        // 映射账号类型: 100=服务号, 1=订阅号
        let serviceType = 1; // 默认订阅号
        if (item.account_type === 100 || item.account_type === '100') {
          serviceType = 2; // 服务号
        }

        // 基础字段（一定存在）
        const baseData: Record<string, unknown> = {
          fakeid,
          nickname: item.mp_name || item.nickname || '',
          alias: item.wxid || item.alias || '',
          round_head_img: item.avatar || item.round_head_img || '',
          signature: item.desc || item.signature || '',
          service_type: serviceType,
          verify_status: item.verify_status || 0,
          dajiala_id: item.mid || item.dajiala_id || null,
          register_time: item.register || item.register_time || null,
          latest_publish: item.lastest_publish || item.latest_publish || null,
          last_synced_at: new Date().toISOString(),
        };

        // 可选字段（可能不存在于旧表结构）
        const optionalFields: Record<string, unknown> = {
          fans: item.fans ? parseInt(String(item.fans)) : null,
          avg_top_read: item.avg_top_read ? parseInt(String(item.avg_top_read)) : null,
          avg_top_praise: item.avg_top_praise ? parseInt(String(item.avg_top_praise)) : null,
          dajiala_index: item.dajiala_index ? parseFloat(String(item.dajiala_index)) : null,
          week_articles: item.week_articles ? parseInt(String(item.week_articles)) : null,
          mp_fetch_sum: item.mp_fetch_sum ? parseInt(String(item.mp_fetch_sum)) : null,
          original_count: item.original_count ? parseInt(String(item.original_count)) : null,
          zhuti: item.zhuti || null,
          industry: item.industry || null,
          area: item.area || null,
          qrcode: item.qrcode || null,
        };

        // 合并所有数据
        const accountData = { ...baseData, ...optionalFields };

        // 过滤掉 null 值（避免覆盖已有数据）
        const filteredData = Object.fromEntries(
          Object.entries(accountData).filter(([_, v]) => v !== null && v !== undefined)
        );

        if (existing) {
          // 更新
          const { error } = await supabase
            .from('official_accounts')
            .update(filteredData)
            .eq('fakeid', fakeid);
          if (!error) updated++;
          else errors.push(`更新 ${fakeid} 失败: ${error.message}`);
        } else {
          // 插入
          const { error } = await supabase
            .from('official_accounts')
            .insert(filteredData);
          if (!error) saved++;
          else errors.push(`插入 ${fakeid} 失败: ${error.message}`);
        }
      } catch (err) {
        errors.push(String(err));
      }
    }

    // 获取当前总数
    const { count: totalSaved } = await supabase
      .from('official_accounts')
      .select('*', { count: 'exact', head: true });

    return NextResponse.json({
      success: true,
      saved,
      updated,
      skipped,
      total: accounts.length,
      totalSaved: totalSaved || 0,
      errors: errors.slice(0, 10),
    });
  } catch (error) {
    return NextResponse.json(
      { error: '保存失败', detail: String(error) },
      { status: 500 }
    );
  }
}
