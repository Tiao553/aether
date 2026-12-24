CREATE TABLE orders (
    id INT PRIMARY KEY,
    customer_id INT NOT NULL,
    total_cents INT NOT NULL,
    status VARCHAR(32) NOT NULL
);

CREATE VIEW active_orders AS
SELECT id, customer_id, total_cents
FROM orders
WHERE status = 'CONFIRMED';

CREATE FUNCTION calc_total(base_cents INT, tax_cents INT)
RETURNS INT
LANGUAGE SQL
AS $$
SELECT base_cents + tax_cents;
$$;

WITH recent_orders AS (
    SELECT id, total_cents
    FROM orders
    WHERE total_cents > 100
)
SELECT id, total_cents
FROM recent_orders;
