/*
 * Supabase-koppeling voor synchronisatie tussen apparaten.
 *
 * - supabaseUrl:  Project URL  (Supabase → Project Settings → API / Data API)
 * - supabaseKey:  publishable key of "anon public" key (NIET de service_role / secret key!)
 *
 * De publishable key is bedoeld om in een website te staan: wat iemand ermee mag,
 * wordt bepaald door de Row Level Security-regels in supabase/schema.sql.
 * Laat beide leeg om het dashboard zonder synchronisatie (alleen dit apparaat) te gebruiken.
 */
window.SPAAR_CONFIG = {
  supabaseUrl: 'https://tvdxvbnrwhhhbjqdxmzn.supabase.co',
  supabaseKey: 'sb_publishable_2HXhqYJv-T6-ld1msQnRAA_nGJUMVC8',
};
