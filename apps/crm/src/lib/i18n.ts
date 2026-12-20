/**
 * Spanish customer pages (feature "spanish", off by default). When a customer's language is Spanish, the customer pages
 * are translated phrase by phrase after they're built. Only text between tags is touched, never links or form values.
 * Machine-style translations written by hand: have a Spanish speaker read them before relying on them.
 */
const ES: [string, string][] = [
  ["Away? Ask to skip or pause", "¿Va a estar fuera? Pida saltar o pausar"],
  ["Your plan for next season is ready →", "Su plan para la próxima temporada está listo →"],
  ["Nothing scheduled right now.", "No hay nada programado por ahora."],
  ["Another signer already chose this option. Please review and sign.", "Otra persona ya eligió esta opción. Revísela y firme."],
  ["Code sent. It works for 15 minutes.", "Código enviado. Vale por 15 minutos."],
  ["Demo mode shows your code here instead of sending it:", "En modo demo el código se muestra aquí en vez de enviarse:"],
  ["Demo: payments here are tests. No money moves.", "Demo: estos pagos son de prueba. No se mueve dinero."],
  ["Demo: this saves a test card. No money moves.", "Demo: esto guarda una tarjeta de prueba. No se mueve dinero."],
  ["Test payment: no money moved.", "Pago de prueba: no se movió dinero."],
  ["Skipped visits aren't billed on per-visit plans.", "Las visitas saltadas no se cobran en planes por visita."],
  ["We charge it when each invoice is approved. You'll get a receipt every time.", "Cobramos cuando se aprueba cada factura. Recibirá un recibo cada vez."],
  ["You'll pay on Stripe's secure page. We never see your card number.", "Pagará en la página segura de Stripe. Nunca vemos el número de su tarjeta."],
  ["You'll enter details on Stripe's secure page.", "Ingresará los datos en la página segura de Stripe."],
  ["so you never have to think about it.", "para no tener que pensar en ello."],
  ["We noticed this during your last visit.", "Lo notamos en su última visita."],
  ["No upcoming plan visits.", "No hay visitas próximas del plan."],
  ["Nothing to renew right now.", "Nada que renovar por ahora."],
  ["Download receipt (PDF)", "Descargar recibo (PDF)"],
  ["Review and sign: ", "Revisar y firmar: "],
  ["Review next season's plan", "Revisar el plan de la próxima temporada"],
  ["Pick the option you like:", "Elija la opción que prefiera:"],
  ["Pause while you're away", "Pausar mientras no está"],
  ["Need something done?", "¿Necesita algo?"],
  ["What do you need?", "¿Qué necesita?"],
  ["Photo (optional)", "Foto (opcional)"],
  ["Note (optional)", "Nota (opcional)"],
  ["Type your full name", "Escriba su nombre completo"],
  ["Skip a visit or pause", "Saltar una visita o pausar"],
  ["Continue to sign", "Continuar para firmar"],
  ["Review and accept", "Revisar y aceptar"],
  ["Turn autopay off", "Desactivar pago automático"],
  ["Set up autopay", "Activar pago automático"],
  ["Autopay is on.", "El pago automático está activo."],
  ["Questions? Call or text ", "¿Preguntas? Llame o envíe un texto al "],
  ["Confirm it's you", "Confirme que es usted"],
  ["Waiting for you", "Pendiente para usted"],
  ["Your documents", "Sus documentos"],
  ["Recent visits", "Visitas recientes"],
  ["Your requests", "Sus solicitudes"],
  ["Send my code", "Enviar mi código"],
  ["Send request", "Enviar solicitud"],
  ["Skip one visit", "Saltar una visita"],
  ["Ask to pause", "Pedir pausa"],
  ["Ask to skip", "Pedir saltar"],
  ["Next season", "Próxima temporada"],
  ["Next visit", "Próxima visita"],
  ["What we did", "Lo que hicimos"],
  ["This season: ", "Esta temporada: "],
  ["See price", "Ver precio"],
  ["Sign here", "Firme aquí"],
  ["Suggested: ", "Sugerido: "],
  ["Your page", "Su página"],
  ["Balance", "Saldo"],
  ["Receipt", "Recibo"],
  ["Photos", "Fotos"],
  ["Manage", "Administrar"],
  ["Autopay", "Pago automático"],
  ["Terms", "Condiciones"],
  ["Total", "Total"],
  ["Clear", "Borrar"],
  ["Back", "Volver"],
  ["Paid ", "Pagado "],
  ["Pay ", "Pagar "],
  ["Sign: ", "Firmar: "],
  ["photos", "fotos"],
  ["due ", "vence "],
  ["Hi ", "Hola "],
  [" at ", " en "],
  ["Overdue", "Vencida"],
  ["Due", "Pendiente"],
];
const DAYS: [string, string][] = [["Monday", "lunes"], ["Tuesday", "martes"], ["Wednesday", "miércoles"], ["Thursday", "jueves"], ["Friday", "viernes"], ["Saturday", "sábado"], ["Sunday", "domingo"],
  ["Mon", "lun"], ["Tue", "mar"], ["Wed", "mié"], ["Thu", "jue"], ["Fri", "vie"], ["Sat", "sáb"], ["Sun", "dom"]];
const MONTHS: [string, string][] = [["January", "enero"], ["February", "febrero"], ["March", "marzo"], ["April", "abril"], ["May", "mayo"], ["June", "junio"], ["July", "julio"], ["August", "agosto"], ["September", "septiembre"], ["October", "octubre"], ["November", "noviembre"], ["December", "diciembre"],
  ["Jan", "ene"], ["Feb", "feb"], ["Mar", "mar"], ["Apr", "abr"], ["Jun", "jun"], ["Jul", "jul"], ["Aug", "ago"], ["Sep", "sep"], ["Oct", "oct"], ["Nov", "nov"], ["Dec", "dic"]];

/** Translate the visible text of a customer page. Script and style contents are left alone. */
export function toSpanish(htmlText: string): string {
  return htmlText.replace(/(<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>)|([^<]+)/g, (m, tag, text) => {
    if (tag || !text || !text.trim()) return m;
    let t = text;
    for (const [en, es] of ES) t = /^\w+$/.test(en) ? t.replace(new RegExp(`\\b${en}\\b`, "g"), es) : t.split(en).join(es);
    for (const [en, es] of [...DAYS, ...MONTHS]) t = t.replace(new RegExp(`\\b${en}\\b`, "g"), es);
    return t;
  }).replace('<html lang="en"', '<html lang="es"');
}
