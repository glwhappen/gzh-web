import { pgTable, serial, timestamp, varchar, text, boolean, integer, bigint, real, index, jsonb, uuid, primaryKey } from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"


export const healthCheck = pgTable("health_check", {
	id: serial().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow(),
});

// 账号配置表
export const accounts = pgTable(
	"accounts",
	{
		id: serial().primaryKey(),
		name: varchar("name", { length: 100 }),
		cookie: text("cookie").notNull(),
		token: varchar("token", { length: 50 }).notNull(),
		fingerprint: varchar("fingerprint", { length: 100 }),
		isValid: boolean("is_valid").default(true).notNull(),
		isDefault: boolean("is_default").default(false).notNull(),
		lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		index("accounts_is_valid_idx").on(table.isValid),
		index("accounts_is_default_idx").on(table.isDefault),
	]
);

// 搜索关键词缓存表
export const searchKeywords = pgTable(
	"search_keywords",
	{
		id: serial().primaryKey(),
		keyword: varchar("keyword", { length: 200 }).notNull(),
		accountId: integer("account_id").references(() => accounts.id),
		totalCount: integer("total_count").default(0).notNull(),
		searchedAt: timestamp("searched_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		index("search_keywords_keyword_idx").on(table.keyword),
		index("search_keywords_account_id_idx").on(table.accountId),
	]
);

// 公众号表
export const officialAccounts = pgTable(
	"official_accounts",
	{
		fakeid: varchar("fakeid", { length: 100 }).primaryKey(),
		nickname: varchar("nickname", { length: 200 }).notNull(),
		alias: varchar("alias", { length: 100 }),
		roundHeadImg: text("round_head_img"),
		serviceType: integer("service_type"),
		signature: text("signature"),
		verifyStatus: integer("verify_status"),
		accountId: integer("account_id").references(() => accounts.id),
		lastArticleTime: timestamp("last_article_time", { withTimezone: true }),
		lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		// 大家拉数据
		dajialaId: integer("dajiala_id"),
		fans: bigint("fans", { mode: "number" }),
		avgTopRead: integer("avg_top_read"),           // 头条平均阅读
		avgTopPraise: integer("avg_top_praise"),       // 头条平均点赞
		dajialaIndex: real("dajiala_index"),           // 大家拉指数
		weekArticles: integer("week_articles"),        // 周发文数
		mpFetchSum: integer("mp_fetch_sum"),           // 抓取文章总数
		originalCount: integer("original_count"),      // 原创文章数
		registerTime: varchar("register_time", { length: 50 }),
		latestPublish: varchar("latest_publish", { length: 50 }),
		zhuti: varchar("zhuti", { length: 200 }),      // 主体名称
		industry: varchar("industry", { length: 100 }), // 行业
		area: varchar("area", { length: 100 }),        // 地区
		qrcode: text("qrcode"),                         // 二维码链接
		// 微信文章统计
		wechatArticleCount: integer("wechat_article_count"),
		syncedArticleCount: integer("synced_article_count"),
		// 同步状态
		isSyncing: boolean("is_syncing").default(false),
		// 监听功能
		monitorEnabled: boolean("monitor_enabled").default(false).notNull(),
		monitorInterval: integer("monitor_interval"), // 监听间隔（分钟）
		lastMonitoredAt: timestamp("last_monitored_at", { withTimezone: true }),
	},
	(table) => [
		index("official_accounts_account_id_idx").on(table.accountId),
		index("official_accounts_last_synced_at_idx").on(table.lastSyncedAt),
		index("official_accounts_dajiala_id_idx").on(table.dajialaId),
	]
);

// 文章表
export const articles = pgTable(
	"articles",
	{
		id: serial().primaryKey(),
		appmsgid: varchar("appmsgid", { length: 50 }).notNull().unique(),
		fakeid: varchar("fakeid", { length: 100 }).notNull().references(() => officialAccounts.fakeid),
		title: varchar("title", { length: 500 }),
		cover: text("cover"),
		link: text("link"),
		digest: text("digest"),
		authorName: varchar("author_name", { length: 100 }),
		createTime: timestamp("create_time", { withTimezone: true }),
		updateTime: timestamp("update_time", { withTimezone: true }),
		publishType: integer("publish_type"),
		isDeleted: boolean("is_deleted").default(false).notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		// 文章正文内容（HTML）
		content: text("content"),
		// 内容抓取时间
		contentFetchedAt: timestamp("content_fetched_at", { withTimezone: true }),
		// 分布式内容抓取租约，避免多个 worker 重复处理同一篇
		contentFetching: boolean("content_fetching").default(false).notNull(),
		contentFetchStartedAt: timestamp("content_fetch_started_at", { withTimezone: true }),
		contentFetchLeaseUntil: timestamp("content_fetch_lease_until", { withTimezone: true }),
		contentFetchLeaseToken: varchar("content_fetch_lease_token", { length: 100 }),
		contentFetchWorkerId: varchar("content_fetch_worker_id", { length: 100 }),
		contentFetchFailedAt: timestamp("content_fetch_failed_at", { withTimezone: true }),
		contentFetchError: text("content_fetch_error"),
		// 文章元数据（JSONB）
		metadata: jsonb("metadata").$type<{
			author?: string | null;
			digest?: string | null;
			cover?: string | null;
			copyrightStat?: number | null;
			sourceUrl?: string | null;
		}>(),
		generatedByUserId: uuid("generated_by_user_id").references(() => appUsers.id, { onDelete: "set null" }),
	},
	(table) => [
		index("articles_fakeid_idx").on(table.fakeid),
		index("articles_create_time_idx").on(table.createTime),
		index("articles_content_fetch_lease_idx").on(table.contentFetchLeaseUntil),
		index("articles_generated_by_user_idx").on(table.generatedByUserId),
	]
);

// 微信请求日志表
export const wechatRequestLogs = pgTable(
	"wechat_request_logs",
	{
		id: serial().primaryKey(),
		// 请求类型: search(搜索公众号) / articles(获取文章列表)
		requestType: varchar("request_type", { length: 20 }).notNull(),
		// 关联账号ID
		accountId: integer("account_id").references(() => accounts.id),
		// 关联公众号ID (仅文章请求)
		fakeid: varchar("fakeid", { length: 100 }),
		// 搜索关键词 (仅搜索请求)
		keyword: varchar("keyword", { length: 200 }),
		// 请求URL
		requestUrl: text("request_url"),
		// 请求参数 (JSON)
		requestParams: text("request_params"),
		// 响应状态码
		responseStatus: integer("response_status"),
		// 微信返回码 (ret字段)
		wechatRetCode: integer("wechat_ret_code"),
		// 微信返回消息
		wechatErrMsg: varchar("wechat_err_msg", { length: 500 }),
		// 是否成功
		isSuccess: boolean("is_success").notNull(),
		// 返回数据条数
		resultCount: integer("result_count"),
		// 请求耗时(毫秒)
		durationMs: integer("duration_ms"),
		// 错误信息
		errorMessage: text("error_message"),
		// 请求时间
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		index("wechat_request_logs_request_type_idx").on(table.requestType),
		index("wechat_request_logs_account_id_idx").on(table.accountId),
		index("wechat_request_logs_created_at_idx").on(table.createdAt),
		index("wechat_request_logs_is_success_idx").on(table.isSuccess),
	]
);

// Authentik 登录用户
export const appUsers = pgTable(
	"app_users",
	{
		id: uuid("id").default(sql`gen_random_uuid()`).primaryKey(),
		subject: text("subject").notNull().unique(),
		username: varchar("username", { length: 120 }),
		email: varchar("email", { length: 320 }),
		displayName: varchar("display_name", { length: 200 }),
		avatarUrl: text("avatar_url"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
		lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
	},
	(table) => [
		index("app_users_email_idx").on(table.email),
	]
);

// 用户对公众号的个性化关系；系统监听状态由所有用户关系汇总得到
export const userOfficialAccountPrefs = pgTable(
	"user_official_account_prefs",
	{
		userId: uuid("user_id").notNull().references(() => appUsers.id, { onDelete: "cascade" }),
		fakeid: varchar("fakeid", { length: 100 }).notNull().references(() => officialAccounts.fakeid, { onDelete: "cascade" }),
		isFavorite: boolean("is_favorite").default(false).notNull(),
		isMonitoring: boolean("is_monitoring").default(false).notNull(),
		favoriteAt: timestamp("favorite_at", { withTimezone: true }),
		monitorEnabledAt: timestamp("monitor_enabled_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.userId, table.fakeid] }),
		index("user_oa_prefs_user_idx").on(table.userId),
		index("user_oa_prefs_fakeid_idx").on(table.fakeid),
		index("user_oa_prefs_monitoring_idx").on(table.fakeid, table.isMonitoring),
		index("user_oa_prefs_favorite_idx").on(table.userId, table.isFavorite),
	]
);

// 用户自己的文章编辑副本；不覆盖全局抓取内容
export const userArticleEdits = pgTable(
	"user_article_edits",
	{
		userId: uuid("user_id").notNull().references(() => appUsers.id, { onDelete: "cascade" }),
		appmsgid: varchar("appmsgid", { length: 50 }).notNull().references(() => articles.appmsgid, { onDelete: "cascade" }),
		content: text("content").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.userId, table.appmsgid] }),
		index("user_article_edits_user_idx").on(table.userId),
		index("user_article_edits_appmsgid_idx").on(table.appmsgid),
		index("user_article_edits_updated_idx").on(table.userId, table.updatedAt),
	]
);

// 类型导出
export type Account = typeof accounts.$inferSelect;
export type InsertAccount = typeof accounts.$inferInsert;
export type SearchKeyword = typeof searchKeywords.$inferSelect;
export type InsertSearchKeyword = typeof searchKeywords.$inferInsert;
export type OfficialAccount = typeof officialAccounts.$inferSelect;
export type InsertOfficialAccount = typeof officialAccounts.$inferInsert;
export type Article = typeof articles.$inferSelect;
export type InsertArticle = typeof articles.$inferInsert;
export type WechatRequestLog = typeof wechatRequestLogs.$inferSelect;
export type InsertWechatRequestLog = typeof wechatRequestLogs.$inferInsert;
export type AppUser = typeof appUsers.$inferSelect;
export type InsertAppUser = typeof appUsers.$inferInsert;
export type UserOfficialAccountPref = typeof userOfficialAccountPrefs.$inferSelect;
export type InsertUserOfficialAccountPref = typeof userOfficialAccountPrefs.$inferInsert;
export type UserArticleEdit = typeof userArticleEdits.$inferSelect;
export type InsertUserArticleEdit = typeof userArticleEdits.$inferInsert;
