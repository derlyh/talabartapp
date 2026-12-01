-- 013_pago_por_orden.sql
-- La modalidad y el valor se definen para cada trabajo, no para cada trabajador.

ALTER TABLE public.registros_produccion
    ADD COLUMN IF NOT EXISTS tipo_pago public.tipo_pago_trabajador NOT NULL DEFAULT 'por_unidad',
    ADD COLUMN IF NOT EXISTS tarifa_aplicada NUMERIC(12,2) NOT NULL DEFAULT 0
        CHECK (tarifa_aplicada >= 0);

-- Conservar, cuando sea posible, la modalidad y tarifa antiguas en órdenes existentes.
UPDATE public.registros_produccion rp
SET tipo_pago = COALESCE(u.tipo_pago, 'por_unidad'),
    tarifa_aplicada = CASE
        WHEN u.tipo_pago = 'por_hora' THEN COALESCE(u.tarifa_hora, 0)
        ELSE COALESCE(u.tarifa_unidad, 0)
    END
FROM public.usuarios u
WHERE rp.trabajador_id = u.id
  AND rp.tarifa_aplicada = 0;

-- Calcular el pago usando la modalidad y el valor guardados en la orden.
CREATE OR REPLACE FUNCTION public.fn_produccion_terminada()
RETURNS TRIGGER AS $$
DECLARE
    v_monto_pago NUMERIC(12,2);
    v_detalle JSONB;
BEGIN
    IF NEW.estado = 'terminado' AND OLD.estado IS DISTINCT FROM 'terminado' THEN
        IF NEW.fecha_fin IS NULL THEN
            NEW.fecha_fin := now();
        END IF;

        UPDATE public.productos
        SET stock = stock + NEW.cantidad,
            estado = 'disponible'
        WHERE id = NEW.producto_id;

        IF NEW.tipo_pago = 'por_hora' THEN
            IF COALESCE(NEW.horas_trabajadas, 0) <= 0 THEN
                RAISE EXCEPTION 'Debes registrar las horas trabajadas para calcular el pago por hora.';
            END IF;
            v_monto_pago := NEW.horas_trabajadas * NEW.tarifa_aplicada;
            v_detalle := jsonb_build_object(
                'tipo', 'por_hora',
                'horas', NEW.horas_trabajadas,
                'tarifa', NEW.tarifa_aplicada,
                'total', v_monto_pago
            );
        ELSE
            v_monto_pago := NEW.cantidad * NEW.tarifa_aplicada;
            v_detalle := jsonb_build_object(
                'tipo', 'por_unidad',
                'cantidad', NEW.cantidad,
                'tarifa', NEW.tarifa_aplicada,
                'total', v_monto_pago
            );
        END IF;

        INSERT INTO public.pagos_trabajadores (
            trabajador_id, registro_produccion_id, monto, tipo_pago, detalle_calculo
        ) VALUES (
            NEW.trabajador_id, NEW.id, v_monto_pago, NEW.tipo_pago, v_detalle
        );
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_produccion_terminada ON public.registros_produccion;
CREATE TRIGGER trg_produccion_terminada
    BEFORE UPDATE ON public.registros_produccion
    FOR EACH ROW EXECUTE FUNCTION public.fn_produccion_terminada();
