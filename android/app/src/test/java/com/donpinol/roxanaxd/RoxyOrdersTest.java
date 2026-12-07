package com.donpinol.roxanaxd;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.util.Calendar;
import org.junit.Test;

public class RoxyOrdersTest {
    @Test public void dosMasTres() {
        assertEquals("Cinco. Dos más tres da cinco.", RoxyOrders.answer("¿Cuánto es dos más tres?"));
    }
    @Test public void conDigitos() {
        assertEquals("5. 2 más 3 da 5.", RoxyOrders.answer("cuanto es 2 + 3"));
    }
    @Test public void multiplicaYDivide() {
        assertEquals("Veinte. Cuatro por cinco da veinte.", RoxyOrders.answer("cuánto es cuatro por cinco"));
        assertEquals("Cinco. Diez entre dos da cinco.", RoxyOrders.answer("cuanto es diez entre dos"));
    }
    @Test public void divisionPorCero() {
        assertEquals("No se puede dividir entre cero.", RoxyOrders.answer("cuanto es 4 / 0"));
    }
    @Test public void hora() {
        Calendar c = Calendar.getInstance();
        c.set(2026, Calendar.DECEMBER, 7, 8, 5, 0);
        assertEquals("Son las 08:05.", RoxyOrders.answer("¿Qué hora es?", c));
    }
    @Test public void fecha() {
        Calendar c = Calendar.getInstance();
        c.set(2026, Calendar.DECEMBER, 7, 8, 5, 0);
        assertEquals("Hoy es lunes 7 de diciembre de 2026.", RoxyOrders.answer("¿Qué fecha es hoy?", c));
    }
    @Test public void desconocido() {
        assertTrue(RoxyOrders.answer("cuéntame un chiste").startsWith("Todavía no sé hacer eso."));
    }
}
