CREATE TABLE IF NOT EXISTS task_queue (
  id SERIAL PRIMARY KEY,
  task_type VARCHAR(50) NOT NULL,
  priority INTEGER DEFAULT 0,
  status VARCHAR(20) DEFAULT 'pending',
  payload JSONB NOT NULL,
  base_url VARCHAR(100),
  request_url TEXT,
  request_method VARCHAR(10) DEFAULT 'GET',
  request_headers JSONB,
  request_body JSONB,
  related_id VARCHAR(100),
  related_type VARCHAR(50),
  page_index INTEGER DEFAULT 0,
  page_total INTEGER,
  retry_count INTEGER DEFAULT 0,
  max_retry INTEGER DEFAULT 3,
  last_error TEXT,
  last_response JSONB,
  result_count INTEGER DEFAULT 0,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  started_at TIMESTAMP WITH TIME ZONE,
  completed_at TIMESTAMP WITH TIME ZONE,
  next_run_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_task_queue_status ON task_queue(status);
CREATE INDEX IF NOT EXISTS idx_task_queue_next_run_at ON task_queue(next_run_at);
CREATE INDEX IF NOT EXISTS idx_task_queue_priority ON task_queue(priority DESC);
CREATE INDEX IF NOT EXISTS idx_task_queue_base_url ON task_queue(base_url);
CREATE INDEX IF NOT EXISTS idx_task_queue_related ON task_queue(related_id, related_type);

COMMENT ON TABLE task_queue IS '任务队列表';
COMMENT ON COLUMN task_queue.task_type IS '任务类型：article_sync, dajiala_sync, search_sync, dajiala_article';
COMMENT ON COLUMN task_queue.priority IS '优先级，数值越大优先级越高';
COMMENT ON COLUMN task_queue.status IS '任务状态：pending, processing, completed, failed, cancelled';
COMMENT ON COLUMN task_queue.payload IS '任务负载数据';
COMMENT ON COLUMN task_queue.base_url IS '基础 URL，用于区分不同数据源';
COMMENT ON COLUMN task_queue.request_url IS '请求 URL';
COMMENT ON COLUMN task_queue.request_method IS '请求方法：GET, POST';
COMMENT ON COLUMN task_queue.request_headers IS '请求头';
COMMENT ON COLUMN task_queue.request_body IS '请求体';
COMMENT ON COLUMN task_queue.related_id IS '关联 ID';
COMMENT ON COLUMN task_queue.related_type IS '关联类型';
COMMENT ON COLUMN task_queue.page_index IS '当前页索引';
COMMENT ON COLUMN task_queue.page_total IS '总页数';
COMMENT ON COLUMN task_queue.retry_count IS '重试次数';
COMMENT ON COLUMN task_queue.max_retry IS '最大重试次数';
COMMENT ON COLUMN task_queue.last_error IS '最后一次错误信息';
COMMENT ON COLUMN task_queue.last_response IS '最后一次响应数据';
COMMENT ON COLUMN task_queue.result_count IS '结果数量';
COMMENT ON COLUMN task_queue.created_at IS '创建时间';
COMMENT ON COLUMN task_queue.started_at IS '开始执行时间';
COMMENT ON COLUMN task_queue.completed_at IS '完成时间';
COMMENT ON COLUMN task_queue.next_run_at IS '下次执行时间';
