-- ============================================================
-- MIGRACIÓN: registro automático de ventas en caja y cancelación
-- ============================================================

ALTER TABLE public.movimientos_caja
    ADD COLUMN IF NOT EXISTS venta_id UUID;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'movimientos_caja_venta_id_fkey'
          AND conrelid = 'public.movimientos_caja'::regclass
    ) THEN
        ALTER TABLE public.movimientos_caja
            ADD CONSTRAINT movimientos_caja_venta_id_fkey
            FOREIGN KEY (venta_id) REFERENCES public.ventas(id) ON DELETE CASCADE;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_movimientos_caja_venta
    ON public.movimientos_caja(venta_id);

-- Mantiene los totales y el movimiento de caja sincronizados con la venta.
CREATE OR REPLACE FUNCTION public.fn_sync_venta_caja()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_caja_id UUID;
    v_monto NUMERIC(12,2);
    v_nuevo_monto NUMERIC(12,2);
BEGIN
    IF TG_OP = 'DELETE' THEN
        SELECT caja_id, monto INTO v_caja_id, v_monto
        FROM public.movimientos_caja
        WHERE venta_id = OLD.id AND categoria = 'Venta'
        LIMIT 1;

        IF FOUND THEN
            UPDATE public.cajas
            SET total_ventas_efectivo = GREATEST(0, COALESCE(total_ventas_efectivo, 0) - COALESCE(v_monto, 0)),
                saldo_esperado = COALESCE(saldo_esperado, 0) - COALESCE(v_monto, 0)
            WHERE id = v_caja_id;
            DELETE FROM public.movimientos_caja WHERE venta_id = OLD.id AND categoria = 'Venta';
        END IF;
        RETURN OLD;
    END IF;

    -- Retirar el registro previo antes de recalcular el movimiento.
    SELECT caja_id, monto INTO v_caja_id, v_monto
    FROM public.movimientos_caja
    WHERE venta_id = NEW.id AND categoria = 'Venta'
    LIMIT 1;

    IF FOUND THEN
        UPDATE public.cajas
        SET total_ventas_efectivo = GREATEST(0, COALESCE(total_ventas_efectivo, 0) - COALESCE(v_monto, 0)),
            saldo_esperado = COALESCE(saldo_esperado, 0) - COALESCE(v_monto, 0)
        WHERE id = v_caja_id;
        DELETE FROM public.movimientos_caja WHERE venta_id = NEW.id AND categoria = 'Venta';
    END IF;

    IF NEW.estado <> 'pagada' OR NEW.metodo_pago <> 'efectivo' OR COALESCE(NEW.total, 0) <= 0 THEN
        RETURN NEW;
    END IF;

    SELECT id INTO v_caja_id
    FROM public.cajas
    WHERE estado = 'abierta'
    ORDER BY fecha_apertura DESC
    LIMIT 1;

    -- Si no hay caja abierta, la venta permanece guardada; no se crea un movimiento fuera de caja.
    IF v_caja_id IS NULL THEN
        RETURN NEW;
    END IF;

    v_nuevo_monto := NEW.total;
    INSERT INTO public.movimientos_caja (caja_id, venta_id, tipo, concepto, monto, categoria, usuario_id)
    VALUES (v_caja_id, NEW.id, 'ingreso', 'Venta #' || substr(NEW.id::text, 1, 8), v_nuevo_monto, 'Venta', NEW.vendedor_id);

    UPDATE public.cajas
    SET total_ventas_efectivo = COALESCE(total_ventas_efectivo, 0) + v_nuevo_monto,
        saldo_esperado = COALESCE(saldo_esperado, 0) + v_nuevo_monto
    WHERE id = v_caja_id;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_venta_caja ON public.ventas;
CREATE TRIGGER trg_sync_venta_caja
AFTER INSERT OR UPDATE OF total, estado, metodo_pago ON public.ventas
FOR EACH ROW EXECUTE FUNCTION public.fn_sync_venta_caja();

DROP TRIGGER IF EXISTS trg_sync_venta_caja_delete ON public.ventas;
CREATE TRIGGER trg_sync_venta_caja_delete
AFTER DELETE ON public.ventas
FOR EACH ROW EXECUTE FUNCTION public.fn_sync_venta_caja();

-- El botón Cancelar ya reintegra el stock en la aplicación y cambia el estado.
-- Este trigger elimina la venta cancelada y sus detalles/cobros relacionados;
-- el trigger DELETE anterior descuenta además el movimiento de caja asociado.
CREATE OR REPLACE FUNCTION public.fn_eliminar_venta_cancelada()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.estado = 'cancelada' AND OLD.estado IS DISTINCT FROM 'cancelada' THEN
        DELETE FROM public.ventas WHERE id = NEW.id;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_eliminar_venta_cancelada ON public.ventas;
CREATE TRIGGER trg_eliminar_venta_cancelada
AFTER UPDATE OF estado ON public.ventas
FOR EACH ROW EXECUTE FUNCTION public.fn_eliminar_venta_cancelada();
