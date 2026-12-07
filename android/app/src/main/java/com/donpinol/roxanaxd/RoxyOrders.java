package com.donpinol.roxanaxd;

import java.text.Normalizer;
import java.util.Calendar;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Órdenes locales de Roxy: hora, fecha y cuentas sencillas. Sin red. */
public final class RoxyOrders {
    private static final String[] UNIDADES = {
        "cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez",
        "once", "doce", "trece", "catorce", "quince", "dieciseis", "diecisiete", "dieciocho", "diecinueve",
        "veinte", "veintiuno", "veintidos", "veintitres", "veinticuatro", "veinticinco", "veintiseis",
        "veintisiete", "veintiocho", "veintinueve"
    };
    private static final String[] DECENAS = {
        "", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"
    };
    private static final String[] DIAS = {
        "domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"
    };
    private static final String[] MESES = {
        "enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre",
        "octubre", "noviembre", "diciembre"
    };
    private static final Map<String, Integer> NUM = new HashMap<>();
    private static final Pattern CUENTA;

    static {
        for (int i = 0; i < UNIDADES.length; i++) NUM.put(UNIDADES[i], i);
        for (int d = 3; d <= 9; d++) NUM.put(DECENAS[d], d * 10);
        NUM.put("cien", 100);
        StringBuilder words = new StringBuilder();
        for (String w : NUM.keySet()) words.append(words.length() == 0 ? "" : "|").append(w);
        String n = "(\\d+|" + words + ")";
        CUENTA = Pattern.compile(n + " (mas|menos|por|entre|dividido entre|dividido por|x|\\+|-|\\*|/) " + n);
    }

    private RoxyOrders() {}

    public static String answer(String question) {
        return answer(question, Calendar.getInstance());
    }

    static String answer(String question, Calendar now) {
        String q = normalize(question);
        if (q.isEmpty()) return "Escribime algo y te contesto.";
        Matcher m = CUENTA.matcher(q);
        if (m.find()) return cuenta(m.group(1), m.group(2), m.group(3));
        if (q.contains("que hora")) {
            return String.format(Locale.ROOT, "Son las %02d:%02d.",
                    now.get(Calendar.HOUR_OF_DAY), now.get(Calendar.MINUTE));
        }
        if (q.contains("fecha") || q.contains("que dia")) {
            return String.format(Locale.ROOT, "Hoy es %s %d de %s de %d.",
                    DIAS[now.get(Calendar.DAY_OF_WEEK) - 1], now.get(Calendar.DAY_OF_MONTH),
                    MESES[now.get(Calendar.MONTH)], now.get(Calendar.YEAR));
        }
        if (q.startsWith("hola") || q.startsWith("buenas")) return "Hola. Soy Roxy.";
        return "Todavía no sé hacer eso. Por ahora respondo la hora, la fecha y cuentas sencillas. "
                + "La conversación en línea está apagada.";
    }

    private static String cuenta(String a, String op, String b) {
        long x = valor(a), y = valor(b);
        String nombre;
        long r;
        switch (op) {
            case "mas": case "+": r = x + y; nombre = "más"; break;
            case "menos": case "-": r = x - y; nombre = "menos"; break;
            case "por": case "x": case "*": r = x * y; nombre = "por"; break;
            default:
                if (y == 0) return "No se puede dividir entre cero.";
                if (x % y != 0) return "Esa división no da un número entero.";
                r = x / y; nombre = "entre"; break;
        }
        boolean palabras = !Character.isDigit(a.charAt(0));
        String res = texto(r, palabras);
        String frase = texto(x, palabras) + " " + nombre + " " + texto(y, palabras) + " da " + res + ".";
        return mayus(res) + ". " + mayus(frase);
    }

    private static long valor(String s) {
        if (Character.isDigit(s.charAt(0))) {
            try { return Long.parseLong(s.length() > 9 ? s.substring(0, 9) : s); } catch (NumberFormatException e) { return 0; }
        }
        return NUM.get(s);
    }

    private static String texto(long n, boolean palabras) {
        if (!palabras || n < 0 || n > 100) return Long.toString(n);
        if (n < 30) return UNIDADES[(int) n];
        if (n == 100) return "cien";
        int d = (int) (n / 10), u = (int) (n % 10);
        return u == 0 ? DECENAS[d] : DECENAS[d] + " y " + UNIDADES[u];
    }

    private static String mayus(String s) {
        return s.isEmpty() ? s : Character.toUpperCase(s.charAt(0)) + s.substring(1);
    }

    static String normalize(String s) {
        if (s == null) return "";
        String t = Normalizer.normalize(s.toLowerCase(Locale.ROOT), Normalizer.Form.NFD)
                .replaceAll("\\p{M}+", "")
                .replaceAll("[¿?¡!,.;:]", " ")
                .replaceAll("\\s+", " ")
                .trim();
        return t;
    }
}
