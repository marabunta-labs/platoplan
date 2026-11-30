# Despliegue de PlatoPlan (web) en Vercel

PlatoPlan es una app Expo (SDK 57) con `react-native-web`. La web se exporta como
un sitio estático (SPA) con `expo export -p web`, que genera la carpeta `dist/`.

## 1. Requisitos previos

- Cuenta en [Vercel](https://vercel.com) y en [Supabase](https://supabase.com).
- El repositorio conectado a Vercel (Git) o el CLI de Vercel instalado.

## 2. Configurar Supabase (producción)

El esquema ya está definido en `supabase/migrations/` con **Row Level Security (RLS)**
activado en todas las tablas y políticas por usuario (`auth.uid() = user_id`), así que
cada usuario solo ve sus propios datos.

1. Crea un proyecto nuevo en Supabase.
2. Crea el esquema (una de estas opciones):
   - **Proyecto vacío (lo más simple):** pega y ejecuta `supabase/schema.sql` completo en el SQL Editor. Ya incluye todas las migraciones; no ejecutes las de abajo además.
   - **Supabase CLI:** `supabase link --project-ref <ref>` y luego `supabase db push`.
   - **Manual:** abre el SQL Editor del panel y ejecuta, en orden, el contenido de:
     1. `supabase/migrations/20240101000000_initial_schema.sql`
     2. `supabase/migrations/20240102000000_add_plan_servings.sql`
     3. `supabase/migrations/20260829000000_plan_names_and_notes.sql`
3. En **Authentication → Providers**, habilita Email (y Google si vas a usar OAuth).
4. **Configura las URLs de redirección (imprescindible para el login con Google en web).**
   En **Authentication → URL Configuration**:
   - **Site URL:** `https://plato-plan.vercel.app` (tu dominio real).
   - **Redirect URLs:** añade todas las que uses, una por línea:
     - `https://plato-plan.vercel.app`
     - `https://plato-plan.vercel.app/**`
     - `http://localhost:8081` (para desarrollo web local)

   > La app pide volver a `window.location.origin` tras el login de Google. Si ese
   > origen no está en la lista de Redirect URLs, Supabase ignora la redirección y
   > la pantalla de login vuelve a aparecer.
   > En el proveedor de Google (Google Cloud Console) recuerda también añadir la
   > **Authorized redirect URI** de Supabase:
   > `https://<tu-proyecto>.supabase.co/auth/v1/callback`.
5. Copia de **Project Settings → API**:
   - `Project URL` → `EXPO_PUBLIC_SUPABASE_URL`
   - `anon public` key → `EXPO_PUBLIC_SUPABASE_ANON_KEY`

> La clave `anon` es pública por diseño; la seguridad la garantiza RLS. **Nunca**
> pongas la `service_role` key en el cliente.

## 3. Variables de entorno en Vercel

En Vercel → Project → **Settings → Environment Variables**, añade (para Production y Preview):

| Nombre | Valor |
| --- | --- |
| `EXPO_PUBLIC_SUPABASE_URL` | `https://<tu-proyecto>.supabase.co` |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | `<tu-anon-key>` |

El prefijo `EXPO_PUBLIC_` es obligatorio para que Expo las incruste en el bundle web.

## 4. Configuración de build (ya incluida)

- `vercel.json` fija el build, la carpeta de salida y las URLs limpias:
  - `buildCommand`: `expo export -p web`
  - `outputDirectory`: `dist`
  - `cleanUrls`: `/privacidad.html` se sirve como `/privacidad`.
  - No hay reescritura global a `/`: la app solo usa la ruta `/` (React Navigation
    sin `linking`; el login con Google vuelve a `window.location.origin`), así que
    las rutas inexistentes devuelven un 404 real con `public/404.html`. Si algún día
    añades rutas propias (Expo Router o `linking`), añade un `rewrites` para ellas.
- `package.json` incluye el script `build:web` (`expo export -p web`).

Si despliegas por Git, Vercel detectará `vercel.json` automáticamente. Si usas el CLI:

```sh
npm install --global vercel@latest
vercel        # primer deploy (preview)
vercel --prod # a producción
```

## 5. SEO y favicon

- El `<head>` (título, descripción única, canonical, Open Graph, Twitter, JSON-LD,
  favicon, `theme-color`, `lang="es"`) está en `public/index.html`, que Expo usa como
  plantilla del SPA. No definas `web.description` ni `web.themeColor` en `app.json`:
  Expo los inyecta además de los de la plantilla y se duplican.
- `public/favicon.png` y `public/og-image.png` (1200×630) se copian a `dist/` en el export.
- `public/robots.txt`, `public/sitemap.xml`, `public/privacidad.html` y `public/404.html`
  también se sirven en la raíz.
- Analítica: `public/consent-ga.js` (banner de cookies + GA4 solo tras aceptar). Para
  activarla pon el ID en `data-ga-id` del `<script>` de `public/index.html` y de
  `public/privacidad.html`; vacío = inactivo.

> **Nota sobre SEO:** al ser una SPA con render en cliente (`web.output: "single"`),
> el HTML inicial contiene las meta tags y un texto estático en español dentro de
> `#root` (qué es, cómo funciona, preguntas frecuentes) que React sustituye al
> montar la app. Mantenlo alineado con las funciones reales. Para un SEO fuerte de
> contenido por páginas haría falta render estático/servidor (requiere migrar a Expo
> Router). Las meta tags, Open Graph y favicon sirven para compartir enlaces y para la
> pestaña del navegador.

## 6. Probar el build en local

```sh
npm run build:web   # genera dist/
npx expo serve      # sirve dist/ en http://localhost:8081
```

## Sincronización con la nube

Con sesión iniciada, la app refleja los datos locales (SQLite) en Supabase
(`src/sync/push-sync.ts`, montada desde `App.tsx`):

- Al abrir la app, al recuperar conexión y cada ~10 s sube lo nuevo o modificado,
  conservando los ids. Cada ~60 s también trae lo que exista en la nube y no esté
  en el dispositivo (restaurar tras borrar datos, o datos creados en otro sitio).
- Lo que borras en un dispositivo se borra en la nube, pero nunca se borran filas
  que este dispositivo no haya subido antes.
- El icono de sincronización de la cabecera muestra ✓ / girando / ⚠ (con el error
  al pasar el ratón). Sin la base de datos creada (`supabase/schema.sql`) mostrará ⚠.
- Es copia de seguridad/sincronización simple: si editas el mismo dato en dos
  dispositivos a la vez, gana el último que sincronice.
