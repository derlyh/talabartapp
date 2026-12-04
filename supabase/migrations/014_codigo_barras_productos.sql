-- ============================================================
-- MIGRACIÓN 014: CÓDIGO DE BARRAS PARA PRODUCTOS
-- Proyecto: TalabartApp
-- Objetivo:
--   1. Agregar el campo codigo_barra a public.productos.
--   2. Limpiar valores vacíos para tratarlos como NULL.
--   3. Evitar que dos productos tengan el mismo código.
--
-- NOTA:
--   El código se guarda como TEXT para conservar ceros iniciales
--   y permitir lectores de códigos de barras USB.
-- ============================================================

BEGIN;

-- 1. Agregar la columna sin modificar los productos existentes.
ALTER TABLE public.productos
ADD COLUMN IF NOT EXISTS codigo_barra TEXT;

-- 2. Convertir cadenas vacías o con solo espacios en NULL.
--    Así se permite que productos sin código sigan registrándose.
UPDATE public.productos
SET codigo_barra = NULL
WHERE codigo_barra IS NOT NULL
  AND BTRIM(codigo_barra) = '';

-- 3. Revisar que no existan códigos repetidos antes de crear
--    el índice único. Si hay repetidos, la migración se detiene
--    y muestra cuáles códigos deben corregirse.
DO $$
DECLARE
    codigos_repetidos TEXT;
BEGIN
    SELECT STRING_AGG(codigo_barra, ', ')
    INTO codigos_repetidos
    FROM (
        SELECT codigo_barra
        FROM public.productos
        WHERE codigo_barra IS NOT NULL
        GROUP BY codigo_barra
        HAVING COUNT(*) > 1
        ORDER BY codigo_barra
        LIMIT 20
    ) AS repetidos;

    IF codigos_repetidos IS NOT NULL THEN
        RAISE EXCEPTION
            'No se puede crear el índice de códigos de barras. Hay códigos repetidos: %',
            codigos_repetidos;
    END IF;
END $$;

-- 4. Índice único: cada código solo puede pertenecer a un producto.
--    Los productos que no tienen código (NULL) no se ven afectados.
CREATE UNIQUE INDEX IF NOT EXISTS idx_productos_codigo_barra_unico
ON public.productos (codigo_barra)
WHERE codigo_barra IS NOT NULL;

-- 5. Documentar el propósito de la columna.
COMMENT ON COLUMN public.productos.codigo_barra IS
'Código de barras único del producto. Se almacena como texto para conservar ceros iniciales. Puede ingresarse manualmente o mediante un lector USB.';

COMMIT;

-- Verificación: consultar los productos y sus códigos de barras.
SELECT id, nombre, codigo_barra
FROM public.productos
ORDER BY nombre;
