set default_transaction_read_only=on;
create temp table v as
select o.id, o.brand, o.customer_id, (o.order_at at time zone 'Asia/Jakarta')::date d,
  nullif(trim(o.cs_retention_name),'') cs, o.product_summary,
  row_number() over (partition by o.customer_id order by o.order_at, o.id) n
from orders o
where o.customer_id is not null and coalesce(o.status_order,'') not in ('cancelled','returned','request_return')
  and (o.order_at at time zone 'Asia/Jakarta')::date <= date '2026-12-04';
create temp table cmax as select customer_id, brand, max(n) mx, max(d) last_d from v group by 1,2;
-- gates: from stage order k to reach order g
create temp table gates(gate text, k int, g int, ord int);
insert into gates values ('New→Developing',1,2,1),('2x→3x',2,3,2),('Developing→Active',3,4,3),('Active→Loyal',5,6,4);
-- Developing→Active: customers who reached order 2 (entered Developing) need order 4; k for 'stuck' = mx in 2..3
create temp table base as
select gt.gate, gt.ord, c.brand, c.customer_id, c.mx, c.last_d,
  case when c.mx >= gt.g then 'naik'
       when (date '2026-12-04' - c.last_d) > case when c.brand='reglow' then 120 else 90 end then 'drop'
       else 'jalan' end st
from gates gt join cmax c on c.mx >= (case gt.gate when 'Developing→Active' then 2 when 'Active→Loyal' then 4 else gt.k end);
\echo == funnel all-time
select brand, gate, count(*) masuk, count(*) filter (where st='naik') naik, count(*) filter (where st='drop') dropn, count(*) filter (where st='jalan') jalan,
 round(100.0*count(*) filter (where st='naik')/nullif(count(*) filter (where st<>'jalan'),0),1) conv_pct
from base group by 1,2,ord order by 1,ord;
\echo == stage counts
select brand, count(*) total, count(*) filter (where mx=1) s1, count(*) filter (where mx between 2 and 3) dev, count(*) filter (where mx between 4 and 5) act, count(*) filter (where mx>=6) loy from cmax group by 1;
