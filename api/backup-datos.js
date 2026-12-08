import nodemailer from 'nodemailer'

export default async function handler(req, res) {
  console.log('Iniciando backup-datos...')

  try {
    const supabaseUrl = process.env.SUPABASE_URL
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    const destinatario = process.env.BACKUP_EMAIL || process.env.GMAIL_USER

    if (!supabaseUrl || !supabaseKey) {
      return res.status(500).json({ error: 'Faltan variables de entorno de Supabase' })
    }
    if (!destinatario) {
      return res.status(500).json({ error: 'Falta BACKUP_EMAIL o GMAIL_USER' })
    }

    const headers = {
      'apikey': supabaseKey,
      'Authorization': `Bearer ${supabaseKey}`,
      'Content-Type': 'application/json'
    }

    // Todas las tablas a exportar
    const tablas = [
      'pacientes',
      'turnos',
      'notas_agenda',
      'configuracion',
      'historial_clinico',
      'cuenta_corriente',
      'paciente_archivos',
      'plan_tratamiento'
    ]

    const datosTablas = {}

    for (const tabla of tablas) {
      try {
        const r = await fetch(`${supabaseUrl}/rest/v1/${tabla}?select=*`, { headers })
        if (r.ok) {
          datosTablas[tabla] = await r.json()
          console.log(`${tabla}: ${datosTablas[tabla].length} registros`)
        } else {
          console.warn(`${tabla}: no disponible`)
          datosTablas[tabla] = []
        }
      } catch (e) {
        console.warn(`Error en tabla ${tabla}:`, e.message)
        datosTablas[tabla] = []
      }
    }

    // Función para escapar valores SQL
    function escapeSql(val) {
      if (val === null || val === undefined) return 'NULL'
      if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE'
      if (typeof val === 'number') return String(val)
      if (typeof val === 'object') return `'${JSON.stringify(val).replace(/'/g, "''")}'`
      return `'${String(val).replace(/'/g, "''")}'`
    }

    // Generar SQL
    const ahora = new Date()
    const fechaISO = ahora.toISOString()

    let sql = `-- Backup Consultorio Dental\n`
    sql += `-- Generado: ${fechaISO}\n`
    sql += `-- Restaurar con:\n`
    sql += `--   1. createdb -U postgres consultorio_backup\n`
    sql += `--   2. psql -U postgres -d consultorio_backup -f este_archivo.sql\n\n`

    sql += `CREATE EXTENSION IF NOT EXISTS "pgcrypto";\n\n`
    sql += `DROP TABLE IF EXISTS public.historial_clinico CASCADE;\n`
    sql += `DROP TABLE IF EXISTS public.paciente_archivos CASCADE;\n`
    sql += `DROP TABLE IF EXISTS public.plan_tratamiento CASCADE;\n`
    sql += `DROP TABLE IF EXISTS public.cuenta_corriente CASCADE;\n`
    sql += `DROP TABLE IF EXISTS public.notas_agenda CASCADE;\n`
    sql += `DROP TABLE IF EXISTS public.turnos CASCADE;\n`
    sql += `DROP TABLE IF EXISTS public.pacientes CASCADE;\n`
    sql += `DROP TABLE IF EXISTS public.configuracion CASCADE;\n\n`

    sql += `CREATE TABLE public.pacientes (id uuid NOT NULL DEFAULT gen_random_uuid(), nombre text NOT NULL, fecha_nacimiento date, telefono text, email text, whatsapp text, obra_social text, nro_afiliado text, domicilio text, localidad text, ocupacion text, antecedentes jsonb DEFAULT '{}'::jsonb, preferencia_notif text DEFAULT 'whatsapp', odontograma jsonb DEFAULT '{}'::jsonb, color_dental text, observaciones text, fecha_alta date DEFAULT now(), proximo_control date, created_at timestamp with time zone DEFAULT now(), dni text, CONSTRAINT pacientes_pkey PRIMARY KEY (id));\n`
    sql += `CREATE TABLE public.configuracion (id uuid NOT NULL DEFAULT gen_random_uuid(), nombre text, apellido text, matricula text, telefono text, email text, direccion text, localidad text, especialidad text, horario_atencion text, notas text, created_at timestamp with time zone DEFAULT now(), CONSTRAINT configuracion_pkey PRIMARY KEY (id));\n`
    sql += `CREATE TABLE public.notas_agenda (id uuid NOT NULL DEFAULT gen_random_uuid(), titulo text NOT NULL, fecha date NOT NULL, hora_inicio text NOT NULL, hora_fin text NOT NULL, created_at timestamp with time zone DEFAULT now(), CONSTRAINT notas_agenda_pkey PRIMARY KEY (id));\n`
    sql += `CREATE TABLE public.turnos (id uuid NOT NULL DEFAULT gen_random_uuid(), paciente_id uuid, fecha date NOT NULL, hora time without time zone NOT NULL, duracion integer DEFAULT 60, motivo text, estado text DEFAULT 'pendiente', observaciones text, recordatorio_enviado boolean DEFAULT false, created_at timestamp with time zone DEFAULT now(), es_sobreturno boolean DEFAULT false, CONSTRAINT turnos_pkey PRIMARY KEY (id), CONSTRAINT turnos_paciente_id_fkey FOREIGN KEY (paciente_id) REFERENCES public.pacientes(id));\n`
    sql += `CREATE TABLE public.cuenta_corriente (id uuid NOT NULL DEFAULT gen_random_uuid(), paciente_id uuid, fecha date NOT NULL, concepto text NOT NULL, diente text, tipo text NOT NULL, importe numeric NOT NULL, codigo_prestacion text, obs text, created_at timestamp with time zone DEFAULT now(), CONSTRAINT cuenta_corriente_pkey PRIMARY KEY (id), CONSTRAINT cuenta_corriente_paciente_id_fkey FOREIGN KEY (paciente_id) REFERENCES public.pacientes(id));\n`
    sql += `CREATE TABLE public.plan_tratamiento (id uuid NOT NULL DEFAULT gen_random_uuid(), paciente_id uuid, diente text, prestacion text NOT NULL, estado text DEFAULT 'pendiente', fecha_realizado date, created_at timestamp with time zone DEFAULT now(), CONSTRAINT plan_tratamiento_pkey PRIMARY KEY (id), CONSTRAINT plan_tratamiento_paciente_id_fkey FOREIGN KEY (paciente_id) REFERENCES public.pacientes(id));\n`
    sql += `CREATE TABLE public.historial_clinico (id uuid NOT NULL DEFAULT gen_random_uuid(), paciente_id uuid, turno_id uuid, fecha date NOT NULL, descripcion text NOT NULL, tratamiento_realizado text, medicacion text, proximo_paso text, created_at timestamp with time zone DEFAULT now(), CONSTRAINT historial_clinico_pkey PRIMARY KEY (id), CONSTRAINT historial_clinico_paciente_id_fkey FOREIGN KEY (paciente_id) REFERENCES public.pacientes(id), CONSTRAINT historial_clinico_turno_id_fkey FOREIGN KEY (turno_id) REFERENCES public.turnos(id));\n`
    sql += `CREATE TABLE public.paciente_archivos (id uuid NOT NULL DEFAULT gen_random_uuid(), paciente_id uuid, name text NOT NULL, path text NOT NULL, tipo text, created_at timestamp with time zone DEFAULT now(), CONSTRAINT paciente_archivos_pkey PRIMARY KEY (id), CONSTRAINT paciente_archivos_paciente_id_fkey FOREIGN KEY (paciente_id) REFERENCES public.pacientes(id));\n\n`

    sql += `BEGIN;\n\n`

    for (const tabla of tablas) {
      const rows = datosTablas[tabla]
      sql += `-- Tabla: ${tabla} (${rows.length} registros)\n`

      if (rows.length === 0) {
        sql += `-- (sin datos)\n\n`
        continue
      }

      const columnas = Object.keys(rows[0])
      sql += `TRUNCATE TABLE ${tabla} CASCADE;\n`

      for (const row of rows) {
        const valores = columnas.map(col => escapeSql(row[col])).join(', ')
        sql += `INSERT INTO ${tabla} (${columnas.join(', ')}) VALUES (${valores});\n`
      }
      sql += `\n`
    }

    sql += `COMMIT;\n`

    // Totales
    const totalPacientes = datosTablas.pacientes?.length ?? 0
    const totalTurnos = datosTablas.turnos?.length ?? 0
    const totalHistorial = datosTablas.historial_clinico?.length ?? 0
    const totalCuenta = datosTablas.cuenta_corriente?.length ?? 0

    // Fecha legible Argentina
    const fechaStr = ahora.toLocaleDateString('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      day: '2-digit', month: '2-digit', year: 'numeric'
    })
    const horaStr = ahora.toLocaleTimeString('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      hour: '2-digit', minute: '2-digit'
    })

    const nombreArchivo = `backup-consultorio-${ahora.toISOString().split('T')[0]}.sql`
    const tamanoKB = Math.round(Buffer.byteLength(sql, 'utf-8') / 1024)

    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px;">
        <div style="background: #378ADD; padding: 20px 24px; border-radius: 10px 10px 0 0;">
          <h1 style="color: #fff; margin: 0; font-size: 20px;">Backup semanal del consultorio</h1>
        </div>
        <div style="background: #f8f8f6; padding: 24px; border-radius: 0 0 10px 10px; border: 1px solid #eee; border-top: none;">
          <p style="font-size: 15px; color: #333; margin: 0 0 16px;">
            Se adjunta el backup completo generado el <strong>${fechaStr} a las ${horaStr} hs</strong>.
          </p>
          <div style="background: #fff; border-radius: 8px; padding: 16px; border: 1px solid #eee; margin-bottom: 16px;">
            <table style="width: 100%; font-size: 14px; color: #333; border-collapse: collapse;">
              <tr><td style="padding: 6px 0; color: #888; border-bottom: 1px solid #f5f5f5;">Pacientes</td><td style="padding: 6px 0; font-weight: bold; text-align: right;">${totalPacientes}</td></tr>
              <tr><td style="padding: 6px 0; color: #888; border-bottom: 1px solid #f5f5f5;">Turnos</td><td style="padding: 6px 0; font-weight: bold; text-align: right;">${totalTurnos}</td></tr>
              <tr><td style="padding: 6px 0; color: #888; border-bottom: 1px solid #f5f5f5;">Registros historial</td><td style="padding: 6px 0; font-weight: bold; text-align: right;">${totalHistorial}</td></tr>
              <tr><td style="padding: 6px 0; color: #888; border-bottom: 1px solid #f5f5f5;">Movimientos cuenta</td><td style="padding: 6px 0; font-weight: bold; text-align: right;">${totalCuenta}</td></tr>
              <tr><td style="padding: 6px 0; color: #888;">Tamaño del archivo</td><td style="padding: 6px 0; font-weight: bold; text-align: right;">${tamanoKB} KB</td></tr>
            </table>
          </div>
          <p style="font-size: 13px; color: #888; margin: 0 0 8px;">
            El archivo adjunto <strong>${nombreArchivo}</strong> es un script SQL listo para restaurar.<br>
            Para restaurar: <code>psql -d tu_base -f ${nombreArchivo}</code>
          </p>
          <p style="font-size: 12px; color: #bbb; margin: 0;">
            Este backup se genera automáticamente cada lunes. No respondas este email.
          </p>
        </div>
      </div>
    `

    const transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: process.env.GMAIL_USER,
        pass: process.env.GMAIL_PASS,
      }
    })

    await transporter.sendMail({
      from: `Consultorio Dental <${process.env.GMAIL_USER}>`,
      to: destinatario,
      subject: `Backup ${fechaStr} — ${totalPacientes} pacientes · ${totalTurnos} turnos`,
      html,
      attachments: [{
        filename: nombreArchivo,
        content: Buffer.from(sql, 'utf-8'),
        contentType: 'application/sql'
      }]
    })

    console.log('Backup enviado OK a:', destinatario)
    return res.status(200).json({
      ok: true,
      destinatario,
      archivo: nombreArchivo,
      tamanoKB,
      registros: {
        pacientes: totalPacientes,
        turnos: totalTurnos,
        notas_agenda: datosTablas.notas_agenda?.length ?? 0,
        configuracion: datosTablas.configuracion?.length ?? 0,
        historial_clinico: totalHistorial,
        cuenta_corriente: totalCuenta,
        paciente_archivos: datosTablas.paciente_archivos?.length ?? 0,
        plan_tratamiento: datosTablas.plan_tratamiento?.length ?? 0
      }
    })

  } catch (err) {
    console.error('ERROR GENERAL backup:', err.message, err.stack)
    return res.status(500).json({ error: err.message })
  }
}