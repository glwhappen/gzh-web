import { supabase } from '@/storage/database/supabase-client';
import { MonitorService } from '@/lib/monitor-service';

export interface OfficialAccountPreference {
  isFavorite: boolean;
  isMonitoring: boolean;
  favoriteAt: string | null;
  monitorEnabledAt: string | null;
  listenerCount: number;
  systemMonitorEnabled: boolean;
  monitorInterval: number | null;
}

export async function getOfficialAccountPreference(
  userId: string | null,
  fakeid: string,
): Promise<OfficialAccountPreference> {
  const [{ data: account }, { count: listenerCount }, prefResult] = await Promise.all([
    supabase
      .from('official_accounts')
      .select('monitor_enabled, monitor_interval')
      .eq('fakeid', fakeid)
      .maybeSingle(),
    supabase
      .from('user_official_account_prefs')
      .select('user_id', { count: 'exact', head: true })
      .eq('fakeid', fakeid)
      .eq('is_monitoring', true),
    userId
      ? supabase
          .from('user_official_account_prefs')
          .select('is_favorite, is_monitoring, favorite_at, monitor_enabled_at')
          .eq('user_id', userId)
          .eq('fakeid', fakeid)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);

  return {
    isFavorite: Boolean(prefResult.data?.is_favorite),
    isMonitoring: Boolean(prefResult.data?.is_monitoring),
    favoriteAt: prefResult.data?.favorite_at || null,
    monitorEnabledAt: prefResult.data?.monitor_enabled_at || null,
    listenerCount: listenerCount || 0,
    systemMonitorEnabled: Boolean(account?.monitor_enabled),
    monitorInterval: account?.monitor_interval || null,
  };
}

export async function updateOfficialAccountPreference(params: {
  userId: string;
  fakeid: string;
  isFavorite?: boolean;
  isMonitoring?: boolean;
}) {
  const now = new Date().toISOString();
  const patch: Record<string, unknown> = {
    user_id: params.userId,
    fakeid: params.fakeid,
    updated_at: now,
  };

  if (typeof params.isFavorite === 'boolean') {
    patch.is_favorite = params.isFavorite;
    patch.favorite_at = params.isFavorite ? now : null;
  }
  if (typeof params.isMonitoring === 'boolean') {
    patch.is_monitoring = params.isMonitoring;
    patch.monitor_enabled_at = params.isMonitoring ? now : null;
  }

  const { error } = await supabase
    .from('user_official_account_prefs')
    .upsert(patch, { onConflict: 'user_id,fakeid' });

  if (error) throw error;

  if (typeof params.isMonitoring === 'boolean') {
    await refreshSystemMonitorState(params.fakeid);
  }

  return getOfficialAccountPreference(params.userId, params.fakeid);
}

async function refreshSystemMonitorState(fakeid: string) {
  const { count } = await supabase
    .from('user_official_account_prefs')
    .select('user_id', { count: 'exact', head: true })
    .eq('fakeid', fakeid)
    .eq('is_monitoring', true);

  if (!count) {
    const { error } = await supabase
      .from('official_accounts')
      .update({
        monitor_enabled: false,
        monitor_interval: null,
        last_monitored_at: null,
      })
      .eq('fakeid', fakeid);
    if (error) throw error;
    return;
  }

  const { data: account } = await supabase
    .from('official_accounts')
    .select('monitor_interval')
    .eq('fakeid', fakeid)
    .single();

  const monitorInterval = account?.monitor_interval || await MonitorService.calculateMonitorInterval(fakeid);
  if (!monitorInterval) {
    throw new Error('文章数量不足，无法计算监听间隔。请先同步至少2篇文章。');
  }

  const { error } = await supabase
    .from('official_accounts')
    .update({
      monitor_enabled: true,
      monitor_interval: monitorInterval,
      last_monitored_at: new Date().toISOString(),
    })
    .eq('fakeid', fakeid);
  if (error) throw error;
}
