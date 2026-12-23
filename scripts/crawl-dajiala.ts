/**
 * 大家拉全量公众号爬取脚本
 * 直接调用大家拉 API 并写入数据库
 */

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const DAJIALA_TOKEN = process.env.DAJIALA_TOKEN;

interface DajialaAccount {
  mid: number;
  mp_name: string;
  biz: string;
  avatar: string;
  fans: string;
  avg_readnum: string;
  avg_praise: string;
  dajiala_index: string;
  publish_total: string;
  recent: string;
  type: string;
  zhuti: string;
  register: string;
}

async function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function fetchDajialaPage(page: number, num: number = 100): Promise<{ accounts: DajialaAccount[]; total: number }> {
  if (!DAJIALA_TOKEN) throw new Error('DAJIALA_TOKEN is required');
  const response = await fetch('https://www.dajiala.com/fbmain/search/v1/senior_search/name', {
    method: 'POST',
    headers: {
      'accept': 'application/json',
      'accesstoken': DAJIALA_TOKEN,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      kw: '',
      page,
      num,
      extra: 0,
      area: '',
      dajiala_index: '',
      fans: '0',
      filter_kw: '',
      industries: '0,',
      kw_type: 0,
      publish_total: '',
      recent: '',
      register: '',
      st: '',
      top_praise: '',
      top_read: '',
      type: '',
      zhuti: '',
    }),
  });

  const data = await response.json();
  return {
    accounts: data.data?.accounts || [],
    total: data.data?.total || 0,
  };
}

async function saveToDatabase(accounts: DajialaAccount[]): Promise<number> {
  if (accounts.length === 0) return 0;

  const records = accounts.map(acc => ({
    fakeid: acc.biz,
    nickname: acc.mp_name,
    alias: '',
    round_head_img: acc.avatar || '',
    service_type: acc.type === '服务号' ? 2 : 1,
    signature: acc.zhuti || '',
    verify_status: 2, // 大家拉收录的都是已认证
    dajiala_id: acc.mid,
    fans: acc.fans || null,
    avg_readnum: acc.avg_readnum || null,
    avg_praise: acc.avg_praise || null,
    dajiala_index: acc.dajiala_index || null,
    last_synced_at: new Date().toISOString(),
  }));

  // 使用 upsert 插入或更新
  const response = await fetch(`${SUPABASE_URL}/rest/v1/official_accounts?on_conflict=fakeid`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': SUPABASE_SERVICE_KEY,
      'Authorization': `Bearer ${SUPABASE_SERVICE_KEY}`,
      'Prefer': 'resolution=merge-duplicates',
    },
    body: JSON.stringify(records),
  });

  if (!response.ok) {
    const error = await response.text();
    console.error('Database error:', error);
    return 0;
  }

  return accounts.length;
}

async function getCurrentCount(): Promise<number> {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/official_accounts?select=count`, {
    headers: {
      'apikey': SUPABASE_SERVICE_KEY,
      'Authorization': `Bearer ${SUPABASE_SERVICE_KEY}`,
      'Prefer': 'count=exact',
    },
  });
  
  const contentRange = response.headers.get('content-range');
  if (contentRange) {
    const total = contentRange.split('/')[1];
    return parseInt(total, 10);
  }
  return 0;
}

async function main() {
  const args = process.argv.slice(2);
  const startPage = parseInt(args[0], 10) || 1;
  const maxPages = parseInt(args[1], 10) || 1000;
  const pageSize = 100;

  console.log(`开始爬取: 起始页=${startPage}, 最大页数=${maxPages}, 每页=${pageSize}条`);
  
  const initialCount = await getCurrentCount();
  console.log(`当前数据库公众号数量: ${initialCount}`);

  let totalSaved = 0;
  let failedPages = 0;

  for (let page = startPage; page < startPage + maxPages; page++) {
    try {
      const { accounts, total } = await fetchDajialaPage(page, pageSize);
      
      if (accounts.length === 0) {
        console.log(`第 ${page} 页没有数据，跳过`);
        await sleep(100);
        continue;
      }

      const saved = await saveToDatabase(accounts);
      totalSaved += saved;

      if (page % 10 === 0) {
        const currentCount = await getCurrentCount();
        console.log(`进度: 第 ${page} 页, 本次保存 ${saved} 条, 累计保存 ${totalSaved} 条, 数据库总数 ${currentCount}, 大家拉总数 ${total}`);
      }

      // 随机延迟 100-300ms，避免请求过快
      await sleep(100 + Math.random() * 200);
      
    } catch (error) {
      console.error(`第 ${page} 页失败:`, error);
      failedPages++;
      if (failedPages > 10) {
        console.error('连续失败超过 10 页，停止爬取');
        break;
      }
      await sleep(1000);
    }
  }

  const finalCount = await getCurrentCount();
  console.log(`\n爬取完成!`);
  console.log(`- 处理页数: ${maxPages}`);
  console.log(`- 保存记录: ${totalSaved}`);
  console.log(`- 失败页数: ${failedPages}`);
  console.log(`- 数据库总数: ${initialCount} -> ${finalCount} (+${finalCount - initialCount})`);
}

main().catch(console.error);
