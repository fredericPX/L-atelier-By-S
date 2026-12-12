// Crée la demande de réservation et la page de paiement Stripe de l'acompte.
// La carte est seulement bloquée (capture manuelle) : elle sera débitée quand Sara accepte.
// Secrets nécessaires : STRIPE_SECRET_KEY, SITE_URL (ex. https://fredericpx.github.io/l-atelier-by-s/)
import Stripe from "npm:stripe@17";
import { createClient } from "npm:@supabase/supabase-js@2";

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!);
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const SITE = (Deno.env.get("SITE_URL") || "").replace(/\/?$/, "/");
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ error: "bad_json" }, 400); }

  const { data, error } = await sb.rpc("insert_booking", { b, st: "awaiting_payment" });
  if (error) return json({ error: error.message }, 400); // slot_taken, closed_hours, unknown_service…
  const { id, deposit } = data as { id: string; deposit: number };

  // On ne renvoie la cliente que vers le site du salon
  const back = typeof b.return_url === "string" && SITE && String(b.return_url).startsWith(SITE)
    ? String(b.return_url) : SITE + "reserver.html";
  const when = new Date(String(b.date) + "T12:00").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });

  try {
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      locale: "fr",
      customer_email: typeof b.email === "string" && b.email.includes("@") ? b.email : undefined,
      line_items: [{
        quantity: 1,
        price_data: {
          currency: "eur",
          unit_amount: Math.round(Number(deposit) * 100),
          product_data: {
            name: `Acompte · rendez-vous du ${when} à ${String(b.time).replace(":", "h")}`,
            description: "L'atelier by S. · débité seulement quand Sara confirme le rendez-vous",
          },
        },
      }],
      payment_intent_data: { capture_method: "manual", metadata: { booking_id: id } },
      metadata: { booking_id: id },
      expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
      success_url: back + "?paid=1",
      cancel_url: back + "?cancel=1",
    });
    await sb.from("bookings").update({ stripe_session: session.id }).eq("id", id);
    return json({ id, deposit, url: session.url });
  } catch (e) {
    await sb.from("bookings").update({ status: "cancelled" }).eq("id", id);
    return json({ error: "stripe: " + (e as Error).message }, 502);
  }
});
