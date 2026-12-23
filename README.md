# Cobranza · gestión de préstamos y cobranza

Aplicación web instalable (PWA) en **React + Vite** con base de datos **Supabase** (Postgres, Auth, RLS y una Edge Function).
Pensada para México: pesos, CURP/RFC, tickets térmicos de 80 mm y cobranza por rutas.

## Qué incluye
- **Solicitudes → aprobación → entrega → cobro.** El cobrador o colaborador solicita; el administrador aprueba viendo un
  análisis del cliente (historial, atrasos, montos y semáforo); se asigna a quien entrega el dinero.
- **Planes de crédito (tarifario):** interés total y número de pagos por plan; cuota = (monto + % total) ÷ pagos.
- **Clientes con ruta y ubicación** (coordenadas), rutas con cobrador, cobros del día en lista o mapa, ruta en Google Maps.
- **Cobros** con registro de pago, cola sin conexión y recibo en **ticket de 80 mm**; anulación de pagos (admin).
- **Entregas** con comprobante imprimible, **Caja** del día, **Cartera**, **Usuarios** y **Planes**.
- Seguridad por empresa y por rol con RLS; la lógica financiera corre en el servidor (funciones SQL).

Roles: Dueño, Administrador (aprueba y gestiona usuarios), Colaborador (ve todo y solicita), Cobrador (su ruta), Solo lectura.

## Estructura
```
src/                         app React (páginas en src/pages)
supabase/migrations/         SQL en orden (se corren de uno en uno)
supabase/seed/               primer usuario y planes iniciales
supabase/functions/admin-usuarios/   Edge Function para altas de usuarios
supabase/config.toml         configuración del CLI de Supabase (opcional)
firebase.json                despliegue en Firebase Hosting (opcional)
```

## 1. Preparar Supabase
1. Crea el proyecto. Recomendado: activar *Enable Data API*, *Grant API access to new tables automatically*
   y *Enable RLS on new tables automatically*.
2. En **SQL Editor**, ejecuta cada archivo de `supabase/migrations/` en orden, **uno por ejecución**
   (el segundo agrega un valor de enum y debe quedar guardado antes del tercero):
   1. `..._schema_base.sql`
   2. `..._estado_por_entregar.sql`
   3. `..._rutas_y_entregas.sql`
   4. `..._solicitudes_y_analisis.sql`
   5. `..._planes_de_credito.sql`
3. Crea tu usuario en *Authentication → Users → Add user* y corre `supabase/seed/01_primer_usuario.sql`
   (cambia los valores marcados), y después `supabase/seed/02_planes_iniciales.sql`.
4. Refresca la API: `notify pgrst, 'reload schema';`
5. Publica la Edge Function `admin-usuarios` (necesaria para el menú Usuarios):
   - Panel de Supabase → *Edge Functions* → crear función con el nombre exacto `admin-usuarios`,
     pegar `supabase/functions/admin-usuarios/index.ts` y publicar, **con la verificación de JWT desactivada**.
   - O con el CLI: `npx supabase login`, `npx supabase link --project-ref TU_REF`, `npx supabase functions deploy admin-usuarios --no-verify-jwt`.
   - Prueba: abrir `https://TU-PROYECTO.supabase.co/functions/v1/admin-usuarios` en el navegador;
     «not found» significa que no está publicada o tiene otro nombre.
6. Si alguna pantalla marca `permission denied`: `grant select, insert, update, delete on all tables in schema public to authenticated;`

## 2. Correr la app
```
cp .env.example .env      # pega la URL y la llave pública (publishable/anon), nunca la secreta
npm install
npm run dev               # http://localhost:5173
```
En Windows, si PowerShell bloquea npm, usa «Símbolo del sistema» o `npm.cmd run dev`.
No abras `index.html` con Live Server: la app necesita Vite.

## 3. Publicar
```
npm run build
npx firebase-tools login
npx firebase-tools init hosting     # carpeta pública: dist · app de una sola página: sí
npx firebase-tools deploy --only hosting
```
Agrega el dominio publicado en Supabase → *Authentication → URL Configuration*.

## Datos de la empresa en el ticket
```sql
update empresas set razon_social = 'Razón social SA de CV', rfc = 'XAXX010101000',
  config = config || '{"telefono":"2221234567","direccion":"Calle y colonia","ticket_pie":"¡Gracias por su pago!"}'::jsonb
where nombre = 'NOMBRE DEL NEGOCIO';
```

## Imprimir en térmica de 80 mm
En el cuadro de impresión elige la impresora térmica, papel de 80 mm y márgenes en «Ninguno».
En Windows instala el driver; en Android necesita un servicio de impresión compatible.

## Notas
- Probado: migraciones y funciones SQL en un Postgres local (cálculo de cuotas, pagos, mora, aprobación, permisos por rol)
  y compilación de la app. **No probado:** impresión en una térmica física, la Edge Function contra un Supabase real y la interfaz en dispositivos.
- El mapa usa teselas de OpenStreetMap (uso ligero). Para mucho tráfico conviene un proveedor propio.
- Pendiente: cierre de caja por cobrador, fotos y documentos del cliente, reportes y recordatorios por WhatsApp.
- Cambiar el nombre de la app: `APP_NAME` en `src/lib.js`, `index.html` y `vite.config.js`.
