-- ============================================================
-- MIGRACIÓN 014: CÓDIGO DE BARRAS PARA PRODUCTOS
-- Proyecto: TalabartApp
--
-- Agrega el código de barras a los productos sin modificar
-- los demás datos existentes.
-- Se usa TEXT para conservar los ceros iniciales.
-- ============================================================

BEGIN;

-- 1. Crear la columna si todavía no existe.
ALTER TABLE public.productos
ADD COLUMN IF NOT EXISTS codigo_barra TEXT;

-- 2. Convertir códigos vacíos o con espacios en NULL.
UPDATE public.productos
SET codigo_barra = NULL
WHERE codigo_barra IS NOT NULL
  AND BTRIM(codigo_barra) = '';

-- 3. Comprobar que no haya códigos repetidos.
-- Si existen, se detiene la migración para evitar asignar
-- el mismo código de barras a más de un producto.
DO $$
DECLARE
    codigos_repetidos TEXT;
BEGIN
    SELECT STRING_AGG(repetido.codigo_barra, ', ')
    INTO codigos_repetidos
    FROM (
        SELECT codigo_barra
        FROM public.productos
        WHERE codigo_barra IS NOT NULL
        GROUP BY codigo_barra
        HAVING COUNT(*) > 1
        LIMIT 20
    ) AS repetido;

    IF codigos_repetidos IS NOT NULL THEN
        RAISE EXCEPTION
            'Hay códigos de barras repetidos. Corrígelos antes de ejecutar esta migración: %',
            codigos_repetidos;
    END IF;
END;
$$;

-- 4. Impedir que se registre el mismo código en dos productos.
-- Los productos sin código (NULL) pueden seguir guardándose.
CREATE UNIQUE INDEX IF NOT EXISTS idx_productos_codigo_barra_unico
ON public.productos (codigo_barra)
WHERE codigo_barra IS NOT NULL;

-- 5. Describir la columna.
COMMENT ON COLUMN public.productos.codigo_barra IS
'Código de barras del producto. Se almacena como texto para conservar ceros iniciales.';

COMMIT;

-- Nota: la consulta de verificación se ejecuta por separado
-- desde el SQL Editor, usando las columnas reales de la tabla.
