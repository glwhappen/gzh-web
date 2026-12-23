GRANT ALL PRIVILEGES ON TABLE task_queue TO anon;
GRANT ALL PRIVILEGES ON TABLE task_queue TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE task_queue_id_seq TO anon;
GRANT USAGE, SELECT ON SEQUENCE task_queue_id_seq TO authenticated;
