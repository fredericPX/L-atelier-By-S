// Réglages de la réservation en ligne.
// mode : "demo" (essai sur un seul téléphone, aucun paiement) ou "supabase" (vraies réservations, acompte par carte avec Stripe).
// supabaseKey est la clé publique « anon » : elle peut être publiée, les règles de la base protègent les données.
window.ATELIER_BOOKING = {
  mode: 'demo',
  supabaseUrl: '',
  supabaseKey: ''
};
