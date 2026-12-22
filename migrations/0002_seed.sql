INSERT INTO workstreams (id, name, color, sort_order, is_default) VALUES
  ('01WS000000000000000000PLAT', 'Platform',   '#2563eb', 1, 0),
  ('01WS000000000000000000MOBL', 'Mobile',      '#16a34a', 2, 0),
  ('01WS000000000000000000DSGN', 'Brand Design','#9333ea', 3, 0),
  ('01WS000000000000000000PERS', 'Personal',   '#64748b', 4, 1),
  ('01WS000000000000000000INFR', 'Infra',      '#ea580c', 5, 0);

INSERT INTO views (id, name, is_system, sort_order) VALUES
  ('01VW000000000000000000ALL0', 'All',         1, 1),
  ('01VW000000000000000000CLAU', 'From Claude', 1, 2),
  ('01VW000000000000000000ARCH', 'Archive',     1, 3);
