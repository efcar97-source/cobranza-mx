-- Planes de crédito del tarifario. Se puede ejecutar varias veces: no duplica.
-- Úsalo después de crear la empresa (si la creaste después de la migración de planes).
insert into public.productos_credito
  (empresa_id, nombre, periodicidad, tipo_interes, tasa_periodo, num_cuotas, interes_total_pct, num_cuotas_min, num_cuotas_max)
select e.id, v.nombre, v.per::periodicidad, 'simple_total', 0, v.n, v.pct, v.n, v.n
  from public.empresas e
  cross join (values
    ('26% a 21 días',   'diario',  21,  26.00),
    ('35% a 30 días',   'diario',  30,  35.00),
    ('44% a 40 días',   'diario',  40,  44.00),
    ('56% a 60 días',   'diario',  60,  56.00),
    ('20% a 2 pagos',   'semanal',  2,  20.00),
    ('40% a 4 pagos',   'semanal',  4,  40.00),
    ('60.20% a 6 pagos','semanal',  6,  60.20),
    ('80% a 8 pagos',   'semanal',  8,  80.00),
    ('50% a 12 pagos',  'semanal', 12,  50.00),
    ('100% a 16 pagos', 'semanal', 16, 100.00),
    ('62% a 20 pagos',  'semanal', 20,  62.00)
  ) as v(nombre, per, n, pct)
 where not exists (select 1 from public.productos_credito p where p.empresa_id = e.id and p.nombre = v.nombre);
