
import React, { useEffect, useMemo, useState } from "react";
import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY;
const supabase = url && anon ? createClient(url, anon) : null;

function App() {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [members, setMembers] = useState([]);
  const [reports, setReports] = useState([]);
  const [ranking, setRanking] = useState([]);
  const [tab, setTab] = useState("ranking");
  const [notice, setNotice] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [signup, setSignup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [absenceStart, setAbsenceStart] = useState(new Date().toISOString().slice(0,10));
  const [absenceEnd, setAbsenceEnd] = useState(new Date().toISOString().slice(0,10));
  const [absenceReason, setAbsenceReason] = useState("");
  const [availability, setAvailability] = useState("");
  const [activity, setActivity] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0,10));
  const [games, setGames] = useState("");
  const [observations, setObservations] = useState("");
  const [selected, setSelected] = useState([]);
  const [images, setImages] = useState([]);

  const isFounder = profile?.role === "founder";

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({data}) => setSession(data.session));
    const {data: listener} = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (session) loadAll();
  }, [session]);

  async function loadAll() {
    const [{data:p}, {data:m}, {data:r}] = await Promise.all([
      supabase.from("profiles").select("*").eq("id", session.user.id).single(),
      supabase.from("members").select("*").eq("active", true).order("display_name"),
      supabase.from("activity_reports").select("*, report_participants(*, members(display_name, roblox_name, whatsapp_name, discord_name)), report_evidence(*)").order("created_at", {ascending:false})
    ]);
    setProfile(p);
    setMembers(m || []);
    setReports(r || []);
    await loadRanking();
  }

  async function loadRanking() {
    const {data} = await supabase.from("monthly_points").select("member_id, points, month_key, members(display_name)").order("points", {ascending:false});
    const month = new Date().toISOString().slice(0,7);
    setRanking((data || []).filter(x => x.month_key === month));
  }

  async function authenticate(e) {
    e.preventDefault();
    setBusy(true);
    setNotice("");
    const fn = signup
      ? supabase.auth.signUp({email, password})
      : supabase.auth.signInWithPassword({email, password});
    const {error} = await fn;
    setBusy(false);
    setNotice(error ? error.message : (signup ? "Cuenta creada. Revisa tu correo si se solicita confirmación." : "Sesión iniciada."));
  }

  async function submitReport(e) {
    e.preventDefault();
    if (!selected.length) return setNotice("Selecciona al menos un integrante.");
    if (images.length > 8) return setNotice("Puedes adjuntar hasta 8 imágenes por reporte.");

    setBusy(true);
    setNotice("");

    const {data: report, error} = await supabase.from("activity_reports").insert({
      activity_name: activity,
      activity_date: date,
      games: games.split(",").map(x => x.trim()).filter(Boolean),
      observations,
      submitted_by: session.user.id,
      status: "pending"
    }).select().single();

    if (error) {
      setBusy(false);
      return setNotice(error.message);
    }

    const rows = selected.map(id => ({
      report_id: report.id,
      member_id: id,
      proposed_points: 15
    }));

    const part = await supabase.from("report_participants").insert(rows);

    if (part.error) {
      setBusy(false);
      return setNotice(part.error.message);
    }

    for (const file of images) {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const path = `${session.user.id}/${report.id}/${crypto.randomUUID()}-${safeName}`;

      const upload = await supabase.storage.from("activity-evidence").upload(path, file, {upsert:false});

      if (upload.error) {
        setBusy(false);
        return setNotice("Reporte guardado, pero falló una imagen: " + upload.error.message);
      }

      const saved = await supabase.from("report_evidence").insert({
        report_id: report.id,
        storage_path: path,
        file_name: file.name
      });

      if (saved.error) {
        setBusy(false);
        return setNotice(saved.error.message);
      }
    }

    setActivity("");
    setGames("");
    setObservations("");
    setSelected([]);
    setImages([]);
    setBusy(false);
    setNotice("Reporte enviado. Los puntos se sumarán cuando Alexa lo apruebe.");
    await loadAll();
  }

  async function decide(reportId, status) {
    const {error} = await supabase.from("activity_reports").update({
      status,
      reviewed_by: session.user.id,
      reviewed_at: new Date().toISOString()
    }).eq("id", reportId);

    setNotice(error ? error.message : (status === "approved" ? "Reporte aprobado y puntos añadidos." : "Reporte rechazado."));
    await loadAll();
  }

  async function submitAbsence(e) {
    e.preventDefault();
    setBusy(true);

    const {error} = await supabase.from("absence_notices").insert({
      admin_id: session.user.id,
      start_date: absenceStart,
      end_date: absenceEnd,
      reason: absenceReason,
      availability
    });

    setBusy(false);
    setNotice(error ? error.message : "Aviso de ausencia enviado.");
    setAbsenceReason("");
    setAvailability("");
  }

  async function updateOwnName(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const name = (f.get("display_name") || "").toString().trim();

    const {error} = await supabase.from("profiles").update({
      display_name: name
    }).eq("id", session.user.id);

    setNotice(error ? error.message : "Tu nombre se actualizó.");
    await loadAll();
  }

  async function addMember(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);

    const payload = Object.fromEntries(
      ["display_name","roblox_name","whatsapp_name","discord_name"].map(
        k => [k, (f.get(k) || "").toString().trim() || null]
      )
    );

    const {error} = await supabase.from("members").insert(payload);
    setNotice(error ? error.message : "Integrante agregado.");
    e.currentTarget.reset();
    await loadAll();
  }

  async function exportWhatsApp() {
    const month = new Date().toISOString().slice(0,7);
    const lines = [
      "*HEAVEN'S DOORS | TABLA DE PUNTOS*",
      `Mes: ${month}`,
      "",
      ...ranking.map((r,i) => `${i+1}. ${r.members?.display_name || "Integrante"} — ${r.points} puntos`)
    ];

    await navigator.clipboard.writeText(lines.join("\n"));
    setNotice("Tabla copiada. Ya puedes pegarla en WhatsApp.");
  }

  async function signOut() {
    await supabase.auth.signOut();
    setProfile(null);
  }

  if (!supabase) return (
    <main className="shell">
      <h1>Heaven’s Doors</h1>
      <p>Falta configurar Supabase. Sigue los pasos del archivo README incluido en el proyecto.</p>
    </main>
  );

  if (!session) return (
    <main className="auth shell">
      <div className="mark">HD</div>
      <p className="eyebrow">ALWAYS HAVE FAITH</p>
      <h1>Heaven’s Doors</h1>
      <p className="muted">Sistema de actividades y puntos</p>

      <form onSubmit={authenticate} className="panel">
        <label>Correo
          <input type="email" required value={email} onChange={e=>setEmail(e.target.value)}/>
        </label>
        <label>Contraseña
          <input type="password" minLength="8" required value={password} onChange={e=>setPassword(e.target.value)}/>
        </label>
        <button disabled={busy}>{busy ? "Un momento..." : signup ? "Crear cuenta de administrador" : "Iniciar sesión"}</button>
        <button type="button" className="linkbtn" onClick={()=>setSignup(!signup)}>
          {signup ? "Ya tengo cuenta" : "Crear cuenta"}
        </button>
      </form>

      {notice && <p className="notice">{notice}</p>}
      <small>Las cuentas nuevas reciben el rol de administrador. La cuenta de fundadora se configura desde Supabase.</small>
    </main>
  );

  if (!profile) return <main className="shell"><p>Cargando perfil...</p></main>;

  return (
    <main className="shell">
      <header className="top">
        <div>
          <div className="mini">HEAVEN’S DOORS</div>
          <h1>Tabla de puntos</h1>
          <p className="muted">Always Have Faith</p>
        </div>
        <div className="user">
          <b>{profile.display_name || session.user.email}</b>
          <span>{isFounder ? "Fundadora" : "Administrador"}</span>
          <button className="outline" onClick={signOut}>Salir</button>
        </div>
      </header>

      <nav>
        {[
          ["ranking","Ranking"],
          ["report","Registrar actividad"],
          ["reports","Reportes"],
          ["absence","Avisar ausencia"],
          ["profile","Mi perfil"],
          ...(isFounder ? [["members","Integrantes"]] : [])
        ].map(([id,label]) => (
          <button key={id} className={tab===id?"active":""} onClick={()=>setTab(id)}>
            {label}
          </button>
        ))}
      </nav>

      {notice && <p className="notice">{notice}</p>}

      {tab==="ranking" && (
        <section className="panel">
          <div className="sectionhead">
            <div>
              <h2>Ranking mensual</h2>
              <p className="muted">Los puntos se acumulan durante el mes actual.</p>
            </div>
            <button className="outline" onClick={exportWhatsApp}>Copiar para WhatsApp</button>
          </div>

          {ranking.length ? (
            <ol className="ranking">
              {ranking.map((r,i) => (
                <li key={r.member_id}>
                  <span>{i+1}. {r.members?.display_name || "Integrante"}</span>
                  <b>{r.points} pts</b>
                </li>
              ))}
            </ol>
          ) : <p className="muted">Todavía no hay puntos aprobados este mes.</p>}

          <p className="hint">Cada participante recibe +15 puntos por actividad completada y aprobada.</p>
        </section>
      )}

      {tab==="report" && (
        <section className="panel">
          <h2>Registrar actividad</h2>
          <p className="muted">El reporte quedará pendiente hasta que Alexa lo revise.</p>

          <form onSubmit={submitReport} className="stack">
            <label>Nombre de la actividad
              <input required value={activity} onChange={e=>setActivity(e.target.value)} placeholder="Ej. Partida de MM2"/>
            </label>
            <label>Fecha
              <input type="date" required value={date} onChange={e=>setDate(e.target.value)}/>
            </label>
            <label>Juego(s)
              <input value={games} onChange={e=>setGames(e.target.value)} placeholder="Roblox, Minecraft..."/>
            </label>

            <label>Participantes <span className="muted">(selecciona a todos los que participaron)</span></label>
            <div className="memberlist">
              {members.map(m => (
                <label className="check" key={m.id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(m.id)}
                    onChange={e=>setSelected(old=>e.target.checked?[...old,m.id]:old.filter(x=>x!==m.id))}
                  />
                  <span>{m.display_name}</span>
                  <small>{[m.roblox_name,m.whatsapp_name,m.discord_name].filter(Boolean).join(" · ")}</small>
                </label>
              ))}
            </div>

            <label>Observaciones
              <textarea value={observations} onChange={e=>setObservations(e.target.value)} placeholder="Detalles adicionales, resultados o aclaraciones"/>
            </label>

            <label>Imágenes de prueba <span className="muted">(puedes seleccionar varias)</span>
              <input type="file" accept="image/*" multiple onChange={e=>setImages(Array.from(e.target.files || []))}/>
            </label>

            {images.length>0 && <p className="hint">{images.length} imagen(es) seleccionada(s): {images.map(f=>f.name).join(", ")}</p>}

            <button disabled={busy}>{busy?"Enviando...":"Enviar reporte para aprobación"}</button>
          </form>
        </section>
      )}

      {tab==="reports" && (
        <section className="panel">
          <h2>Reportes de actividades</h2>
          {reports.length===0 && <p className="muted">No hay reportes todavía.</p>}

          <div className="reportlist">
            {reports.map(r => (
              <article className="report" key={r.id}>
                <div className="sectionhead">
                  <div>
                    <h3>{r.activity_name}</h3>
                    <p className="muted">{r.activity_date} · {(r.games||[]).join(", ")}</p>
                  </div>
                  <span className={`status ${r.status}`}>
                    {r.status==="pending"?"Pendiente":r.status==="approved"?"Aprobado":"Rechazado"}
                  </span>
                </div>

                <p><b>Participantes:</b> {(r.report_participants||[]).map(p=>p.members?.display_name).filter(Boolean).join(", ")}</p>
                <p><b>Puntos propuestos:</b> +15 por participante</p>
                {r.observations && <p>{r.observations}</p>}

                {(r.report_evidence||[]).map(ev => (
                  <Evidence key={ev.id} ev={ev} supabase={supabase}/>
                ))}

                {isFounder && r.status==="pending" && (
                  <div className="actions">
                    <button onClick={()=>decide(r.id,"approved")}>Aprobar</button>
                    <button className="danger" onClick={()=>decide(r.id,"rejected")}>Rechazar</button>
                  </div>
                )}
              </article>
            ))}
          </div>
        </section>
      )}

      {tab==="absence" && (
        <section className="panel">
          <h2>Aviso de ausencia</h2>
          <p className="muted">Informa los días en que no estarás disponible y cuándo puedes apoyar.</p>

          <form onSubmit={submitAbsence} className="stack">
            <label>Desde
              <input type="date" required value={absenceStart} onChange={e=>setAbsenceStart(e.target.value)}/>
            </label>
            <label>Hasta
              <input type="date" required min={absenceStart} value={absenceEnd} onChange={e=>setAbsenceEnd(e.target.value)}/>
            </label>
            <label>Motivo
              <textarea required value={absenceReason} onChange={e=>setAbsenceReason(e.target.value)} placeholder="Explica brevemente el motivo"/>
            </label>
            <label>Disponibilidad
              <textarea value={availability} onChange={e=>setAvailability(e.target.value)} placeholder="Días u horarios en los que sí puedes apoyar"/>
            </label>
            <button disabled={busy}>Enviar aviso</button>
          </form>
        </section>
      )}

      {tab==="profile" && (
        <section className="panel">
          <h2>Mi perfil</h2>
          <form onSubmit={updateOwnName} className="stack">
            <label>Nombre visible
              <input name="display_name" defaultValue={profile.display_name || ""} required/>
            </label>
            <label>Correo
              <input value={session.user.email} disabled/>
            </label>
            <label>Rol
              <input value={isFounder ? "Fundadora" : "Administrador"} disabled/>
            </label>
            <button>Guardar nombre</button>
          </form>
        </section>
      )}

      {tab==="members" && isFounder && (
        <section className="panel">
          <h2>Administrar integrantes</h2>
          <form onSubmit={addMember} className="stack">
            <label>Nombre principal
              <input name="display_name" required placeholder="Nombre o apodo en HD"/>
            </label>
            <label>Usuario de Roblox
              <input name="roblox_name" placeholder="Usuario de Roblox"/>
            </label>
            <label>Nombre en WhatsApp
              <input name="whatsapp_name" placeholder="Nombre o apodo en WhatsApp"/>
            </label>
            <label>Nombre en Discord
              <input name="discord_name" placeholder="Usuario de Discord"/>
            </label>
            <button>Agregar integrante</button>
          </form>

          <h3>Integrantes registrados</h3>
          <ul>
            {members.map(m => (
              <li key={m.id}>
                {m.display_name} <small>— {[m.roblox_name,m.whatsapp_name,m.discord_name].filter(Boolean).join(" / ")}</small>
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer>HEAVEN’S DOORS · ALWAYS HAVE FAITH</footer>
    </main>
  );
}

function Evidence({ev, supabase}) {
  const [url,setUrl] = useState("");

  useEffect(() => {
    supabase.storage.from("activity-evidence")
      .createSignedUrl(ev.storage_path,3600)
      .then(({data}) => setUrl(data?.signedUrl || ""));
  },[ev.storage_path]);

  return url
    ? <a className="evidence" href={url} target="_blank" rel="noreferrer">Ver evidencia: {ev.file_name}</a>
    : <p className="hint">Cargando evidencia…</p>;
}

export default App;
