// Kept apart from db.ts so tests can build the same view without Tauri. IF NOT EXISTS because
// initDB can run twice at once (React dev double effect): both DROPs may land before either CREATE.
export const KIRIMDEV_BLASTS_VIEW = `CREATE VIEW IF NOT EXISTS kirimdev_blasts AS
    SELECT r.id, 'broadcast' AS source, b.phone_number_id, b.brand, r.broadcast_id AS campaign_key,
      b.name AS campaign, b.template_name, r.status, r.error_code, r.error_message,
      COALESCE(r.sent_at, r.failed_at, r.created_at) AS created_at, r.phone_number AS to_number, r.customer_id
    FROM kirimdev_broadcast_recipients r JOIN kirimdev_broadcasts b ON b.id = r.broadcast_id
    UNION ALL
    SELECT m.id, 'template', m.phone_number_id, m.brand,
      m.phone_number_id || '|' || m.template_name || '|' || date(m.created_at, '+7 hours'),
      COALESCE(a.cs_name, '') || ' - ' || m.template_name || ' ' || strftime('%d/%m/%Y', datetime(m.created_at, '+7 hours')),
      m.template_name, m.status, m.error_code, NULL, m.created_at, m.to_number, m.customer_id
    FROM kirimdev_messages m LEFT JOIN kirimdev_accounts a ON a.phone_number_id = m.phone_number_id
    WHERE m.direction = 'outbound' AND m.template_name IS NOT NULL`
