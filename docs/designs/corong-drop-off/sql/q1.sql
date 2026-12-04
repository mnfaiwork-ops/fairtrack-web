set default_transaction_read_only=on;
\echo == funnel
with v as (
select o.id, o.brand, o.customer_id, (o.order_at at time zone 'Asia/Jakarta')::date d,
  coalesce(nullif(trim(o.cs_retention_name),''),'(tanpa CS retensi)') cs, o.product_summary,
  row_number() over (partition by o.customer_id order by o.order_at, o.id) n
from orders o
where o.customer_id is not null and coalesce(o.status_order,'') not in ('cancelled','returned','request_return')
  and (o.order_at at time zone 'Asia/Jakarta')::date <= date '2026-12-04'),
cmax as (select customer_id, brand, max(n) mx, max(d) last_d from v group by 1,2),
gates(gate,entry,need,ord) as (values ('1 New→Developing',1,2,1),('2 2x→3x',2,3,2),('3 Developing→Active',2,4,3),('4 Active→Loyal',4,6,4)),
base as (
select gt.gate, gt.ord, gt.entry, gt.need, c.brand, c.customer_id, c.mx, c.last_d,
  case when c.mx >= gt.need then 'naik'
       when (date '2026-12-04' - c.last_d) > case when c.brand='reglow' then 120 else 90 end then 'drop'
       else 'jalan' end st
from gates gt join cmax c on c.mx >= gt.entry)
select brand, gate, count(*) masuk, count(*) filter (where st='naik') naik, count(*) filter (where st='drop') dropn, count(*) filter (where st='jalan') jalan,
 round(100.0*count(*) filter (where st='naik')/nullif(count(*) filter (where st<>'jalan'),0),1) conv_pct
from base group by 1,2 order by 1,2;
\echo == funnel cohort entry Des25-Agu26
with v as (
select o.id, o.brand, o.customer_id, (o.order_at at time zone 'Asia/Jakarta')::date d,
  coalesce(nullif(trim(o.cs_retention_name),''),'(tanpa CS retensi)') cs, o.product_summary,
  row_number() over (partition by o.customer_id order by o.order_at, o.id) n
from orders o
where o.customer_id is not null and coalesce(o.status_order,'') not in ('cancelled','returned','request_return')
  and (o.order_at at time zone 'Asia/Jakarta')::date <= date '2026-12-04'),
cmax as (select customer_id, brand, max(n) mx, max(d) last_d from v group by 1,2),
gates(gate,entry,need,ord) as (values ('1 New→Developing',1,2,1),('2 2x→3x',2,3,2),('3 Developing→Active',2,4,3),('4 Active→Loyal',4,6,4)),
base as (
select gt.gate, gt.ord, gt.entry, gt.need, c.brand, c.customer_id, c.mx, c.last_d,
  case when c.mx >= gt.need then 'naik'
       when (date '2026-12-04' - c.last_d) > case when c.brand='reglow' then 120 else 90 end then 'drop'
       else 'jalan' end st
from gates gt join cmax c on c.mx >= gt.entry)
, ent as (select b.*, (select d from v where v.customer_id=b.customer_id and v.n=b.entry) ed from base b)
select brand, gate, count(*) masuk, count(*) filter (where st='naik') naik, count(*) filter (where st='drop') dropn, count(*) filter (where st='jalan') jalan,
 round(100.0*count(*) filter (where st='naik')/nullif(count(*) filter (where st<>'jalan'),0),1) conv_pct
from ent where ed between date '2025-12-01' and date '2026-08-31' group by 1,2 order by 1,2;
