// Reçoit les avis de Stripe : acompte bloqué (demande à valider), paiement abandonné, blocage expiré.
// À déployer SANS vérification JWT. Secrets : STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET
import Stripe from "npm:stripe@17";
import { createClient } from "npm:@supabase/supabase-js@2";

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!);
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const crypto = Stripe.createSubtleCryptoProvider();

Deno.serve(async (req) => {
  const sig = req.headers.get("stripe-signature");
  const body = await req.text();
  let ev: Stripe.Event;
  try {
    ev = await stripe.webhooks.constructEventAsync(body, sig!, Deno.env.get("STRIPE_WEBHOOK_SECRET")!, undefined, crypto);
  } catch (e) {
    return new Response("signature invalide: " + (e as Error).message, { status: 400 });
  }

  if (ev.type === "checkout.session.completed") {
    const s = ev.data.object as Stripe.Checkout.Session;
    const id = s.metadata?.booking_id;
    if (id) await sb.from("bookings").update({ status: "pending", stripe_pi: String(s.payment_intent) })
      .eq("id", id).eq("status", "awaiting_payment");
  }
  if (ev.type === "checkout.session.expired") {
    const s = ev.data.object as Stripe.Checkout.Session;
    const id = s.metadata?.booking_id;
    if (id) await sb.from("bookings").update({ status: "cancelled" }).eq("id", id).eq("status", "awaiting_payment");
  }
  if (ev.type === "payment_intent.canceled") {
    // blocage de 7 jours expiré sans réponse de Sara (ou annulé)
    const pi = ev.data.object as Stripe.PaymentIntent;
    const id = pi.metadata?.booking_id;
    if (id) await sb.from("bookings").update({ status: "expired" }).eq("id", id).eq("status", "pending");
  }
  return new Response(JSON.stringify({ received: true }), { headers: { "Content-Type": "application/json" } });
});
