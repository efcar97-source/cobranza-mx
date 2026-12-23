-- =====================================================================
-- MIGRACIÓN 02 · PARTE A  (ejecutar PRIMERO y por separado)
-- Agrega el estado "por_entregar" a los préstamos.
-- =====================================================================
alter type estado_prestamo add value if not exists 'por_entregar' before 'activo';
