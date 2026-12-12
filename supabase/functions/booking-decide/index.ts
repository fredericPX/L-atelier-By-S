// Sara accepte (l'acompte est débité) ou refuse (la carte est libérée, rien n'est prélevé).
// Réservé à un compte connecté de l'app. Secret : STRIPE_SECRET_KEY
import Stripe from "npm:stripe@17";
import { createClient } from "npm:@supabase/supabase-js@2";

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!);
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer /, "");
  const { data: u } = await sb.auth.getUser(token);
  if (!u?.user) return json({ error: "Connexion requise" }, 401);

  const { id, accept } = await req.json();
  const { data: b } = await sb.from("bookings").select("*").eq("id", id).single();
  if (!b) return json({ error: "Demande introuvable" }, 404);
  if (b.status !== "pending") return json({ error: "Cette demande a déjà été traitée (" + b.status + ")" }, 409);

  try {
    if (b.stripe_pi) {
      if (accept) await stripe.paymentIntents.capture(b.stripe_pi);
      else await stripe.paymentIntents.cancel(b.stripe_pi);
    }
  } catch (e) {
    const msg = (e as Error).message;
    if (/expired|canceled/i.test(msg)) {
      await sb.from("bookings").update({ status: "expired" }).eq("id", id);
      return json({ error: "Le blocage de la carte a expiré (plus de 7 jours). Demandez à la cliente de réserver à nouveau." }, 409);
    }
    return json({ error: "Stripe : " + msg }, 502);
  }
  const { data: out } = await sb.from("bookings")
    .update({ status: accept ? "accepted" : "refused", decided_at: new Date().toISOString() })
    .eq("id", id).select().single();
  return json(out);
});
