-- ============================================================
-- MIGRACIÓN: registro automático de ventas en caja y historial por días
-- ============================================================

ALTER TABLE IF EXISTS public.movimientos_caja
    ADD COLUMN IF NOT EXISTS venta_id UUID;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'movimientos_caja'
          AND column_name = 'venta_id'
    ) THEN
        IF NOT EXISTS (
            SELECT 1
            FROM pg_constraint
            WHERE conname = 'movimientos_caja_venta_id_fkey'
        ) THEN
            ALTER TABLE public.movimientos_caja
                ADD CONSTRAINT movimientos_caja_venta_id_fkey
                FOREIGN KEY (venta_id)
                REFERENCES public.ventas(id)
                ON DELETE CASCADE;
        END IF;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_movimientos_caja_venta
    ON public.movimientos_caja(venta_id);

CREATE OR REPLACE FUNCTION public.fn_registrar_venta_en_caja()
RETURNS TRIGGER AS $$
DECLARE
    v_caja_id UUID;
BEGIN
    IF TG_OP NOT IN ('INSERT', 'UPDATE') THEN
        RETURN NEW;
    END IF;

    IF NEW.metodo_pago IS DISTINCT FROM 'efectivo' THEN
        RETURN NEW;
    END IF;

    IF NEW.estado IS DISTINCT FROM 'pagada' THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'UPDATE' AND OLD.estado IS NOT DISTINCT FROM NEW.estado AND OLD.metodo_pago IS NOT DISTINCT FROM NEW.metodo_pago THEN
        RETURN NEW;
    END IF;

    SELECT id INTO v_caja_id
    FROM public.cajas
    WHERE estado = 'abierta'
    ORDER BY fecha_apertura DESC
    LIMIT 1;

    IF v_caja_id IS NULL THEN
        RETURN NEW;
    END IF;

    DELETE FROM public.movimientos_caja
    WHERE venta_id = NEW.id;

    INSERT INTO public.movimientos_caja (
        caja_id,
        venta_id,
        tipo,
        concepto,
        monto,
        categoria,
        usuario_id
    ) VALUES (
        v_caja_id,
        NEW.id,
        'ingreso',
        'Venta #' || substr(NEW.id::text, 1, 8),
        COALESCE(NEW.total, 0),
        'Venta',
        NEW.vendedor_id
    );

    UPDATE public.cajas
    SET total_ventas_efectivo = COALESCE(total_ventas_efectivo, 0) + COALESCE(NEW.total, 0),
        saldo_esperado = COALESCE(saldo_esperado, 0) + COALESCE(NEW.total, 0)
    WHERE id = v_caja_id;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_registrar_venta_en_caja ON public.ventas;
CREATE TRIGGER trg_registrar_venta_en_caja
AFTER INSERT OR UPDATE OF estado, metodo_pago ON public.ventas
FOR EACH ROW
EXECUTE FUNCTION public.fn_registrar_venta_en_caja();

-- ============================================================
-- Nota:
-- Este trigger registra automáticamente las ventas en efectivo en la
-- caja abierta actual y deja un historial por días consultable desde la
-- tabla public.cajas.
-- ============================================================
