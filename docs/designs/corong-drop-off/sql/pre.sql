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
