import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const ALLOWED_ORIGINS = ['https://crescen.app', 'http://localhost:8081', 'http://localhost:8082', 'http://localhost:19006'];

function getCorsHeaders(req: Request) {
  const origin = req.headers.get('origin') ?? '';
  const allowedOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);

  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const { message, category, context } = await req.json();

    if (!message || message.trim().length === 0) {
      return new Response(JSON.stringify({ error: "Mensaje requerido" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Obtener usuario del token
    const authHeader = req.headers.get("authorization") ?? "";
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    let userId: string | null = null;
    let userEmail: string | null = null;
    if (authHeader.startsWith("Bearer ")) {
      const token = authHeader.replace("Bearer ", "");
      const { data: { user } } = await supabase.auth.getUser(token);
      userId = user?.id ?? null;
      userEmail = user?.email ?? null;
    }

    // Guardar en tabla feedback
    const { error: dbError } = await supabase.from("feedback").insert({
      user_id: userId,
      user_email: userEmail,
      message: message.trim().slice(0, 2000),
      category: category || "general",
      context: context || {},
      created_at: new Date().toISOString(),
    });

    if (dbError) {
      console.error("DB error:", dbError);
    }

    // Enviar email al admin vía Resend
    const resendKey = Deno.env.get("RESEND_API_KEY");
    const adminEmail = Deno.env.get("ADMIN_EMAIL") || "admin@crescen.app";

    if (resendKey) {
      const categoryLabel = category === "bug" ? "🐛 Bug" : category === "reconexion" ? "🔌 Reconexión" : "💬 Feedback";

      const emailBody = `
<div style="font-family: -apple-system, sans-serif; max-width: 600px; margin: 0 auto; background: #0B0E11; color: #F0F2F5; padding: 24px; border-radius: 12px;">
  <h2 style="color: #DC2626; margin-bottom: 16px;">${categoryLabel} — Crescen</h2>
  <p style="color: #6B7A8D; font-size: 12px;">De: ${userEmail || "anónimo"}</p>
  <div style="background: #13171C; border: 1px solid #1E242C; border-radius: 8px; padding: 16px; margin: 16px 0;">
    <p style="white-space: pre-wrap; line-height: 1.6;">${message.trim()}</p>
  </div>
  <h3 style="color: #6B7A8D; font-size: 12px; text-transform: uppercase; letter-spacing: 1px;">Contexto</h3>
  <pre style="background: #1A1F27; border: 1px solid #2A3140; border-radius: 8px; padding: 12px; font-size: 11px; overflow-x: auto;">${JSON.stringify(context || {}, null, 2)}</pre>
</div>`;

      await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${resendKey}`,
        },
        body: JSON.stringify({
          from: "Crescen <noreply@crescen.app>",
          to: [adminEmail],
          subject: `${categoryLabel} de ${userEmail || "usuario anónimo"}`,
          html: emailBody,
        }),
      });
    }

    return new Response(JSON.stringify({ ok: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("Error:", e);
    return new Response(JSON.stringify({ error: "Error interno" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
