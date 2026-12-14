# Guía de publicación y auto-actualizaciones (Velox)

Esta guía resume cómo firmar, empaquetar y publicar una versión de Velox para Windows con instalador NSIS y actualizaciones automáticas (`tauri-plugin-updater` v2).

---

## 1. Generar el par de llaves de firma (una sola vez)

El auto-actualizador de Tauri v2 verifica cada descarga con firma criptográfica `minisign`.

```powershell
pnpm tauri signer generate -w "$HOME\.tauri\velox.key"
```

El comando te pedirá una contraseña opcional y producirá:
- **Clave privada:** `~/.tauri/velox.key` (NO la subas nunca al repositorio).
- **Clave pública:** `~/.tauri/velox.key.pub` (es segura para el repo y la app).

---

## 2. Configurar clave pública y secrets en GitHub

1. **Clave pública (elige una de las dos opciones):**
   - **Opción recomendada (en el repo):** copia el contenido de `velox.key.pub` en `src-tauri/tauri.conf.json` bajo `plugins.updater.pubkey`.
   - **Opción por variable de CI:** agrega una variable de repositorio `VELOX_UPDATER_PUBKEY` en **Settings → Secrets and variables → Actions → Variables** (el binario la lee en tiempo de compilación).
   - Mientras `pubkey` esté vacía en compilaciones locales/dev, Velox arranca sin errores y muestra en **Ajustes → Acerca de** el aviso *"Actualizaciones automáticas no configuradas en esta compilación local"*.

2. **Secrets privados en GitHub (**Settings → Secrets and variables → Actions → Secrets**):**
   - `TAURI_SIGNING_PRIVATE_KEY`: contenido completo de `~/.tauri/velox.key`.
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: la contraseña elegida al generar la llave (déjala vacía si no pusiste contraseña).

3. **Endpoint de actualizaciones:**
   - Por defecto `src-tauri/tauri.conf.json` apunta a:
     `https://github.com/zredo19/velox/releases/latest/download/latest.json`
   - Si publicas desde otro repositorio o fork, actualiza esa URL en `src-tauri/tauri.conf.json` (`plugins.updater.endpoints`).

---

## 3. Actualizar la versión antes de publicar

Actualiza el número de versión (SemVer) en los tres archivos para mantenerlos sincronizados:

1. `package.json` → `"version": "0.2.0"`
2. `src-tauri/tauri.conf.json` → `"version": "0.2.0"`
3. `src-tauri/Cargo.toml` → `version = "0.2.0"`

Verifica que todo pase en limpio:

```powershell
pnpm build
node --test tests/*.test.ts
cd src-tauri; cargo check --tests; cargo clippy --all-targets
```

---

## 4. Lanzar una release

Haz commit del cambio de versión, crea el tag `v*` y empújalo:

```powershell
git commit -am "chore(release): bump version to 0.2.0"
git tag v0.2.0
git push origin main --tags
```

Qué hace `.github/workflows/release.yml` automáticamente en `windows-latest`:
1. Instala Node 24, pnpm 11 y Rust estable.
2. Ejecuta `pnpm build`, `node --test tests/*.test.ts` y `cargo check --tests`.
3. Construye el instalador NSIS (`installMode: currentUser`, idiomas Español/Inglés, compresión LZMA) con `tauri-apps/tauri-action`.
4. Si existe `TAURI_SIGNING_PRIVATE_KEY`, firma el artefacto (`.sig`) y genera `latest.json`.
5. Crea un **borrador (draft)** en GitHub Releases con el instalador `.exe` adjunto.

También puedes lanzar el workflow manualmente desde la pestaña **Actions → Release Velox → Run workflow**.

---

## 5. Revisar y publicar el borrador

1. Abre **GitHub → Releases**, revisa el borrador `Velox v0.2.0`.
2. Completa las notas de versión (Velox las resume en **Ajustes → Acerca de** cuando detecta una nueva versión).
3. Verifica que estén adjuntos el instalador `Velox_0.2.0_x64-setup.exe`, su `.sig` y `latest.json`.
4. Pulsa **Publish release**.

Desde ese momento, cualquier usuario con una versión anterior firmada podrá ir a **Ajustes → Acerca de → Buscar actualizaciones**, descargar el paquete con progreso en vivo y reiniciar para aplicar.
