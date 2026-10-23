# ============================================================
# Crescen - Script de deploy a Cloudflare Pages
# Uso: powershell -ExecutionPolicy Bypass -File scripts\deploy.ps1
# ============================================================

$ErrorActionPreference = "Stop"

$ROOT = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$DEPLOY_DIR = Join-Path $ROOT "deploy_output"

Write-Host ""
Write-Host "Crescen Deploy Pipeline" -ForegroundColor Cyan
Write-Host "=================================================="

# 1. Build Expo web
Write-Host ""
Write-Host "[1/5] Building Expo web..." -ForegroundColor Yellow
Push-Location $ROOT
try {
    npx expo export --platform web
    if ($LASTEXITCODE -ne 0) { throw "Expo export failed" }
} finally {
    Pop-Location
}
Write-Host "  OK - Expo web build complete (dist/)" -ForegroundColor Green

# 2. Crear directorio de output limpio
Write-Host ""
Write-Host "[2/5] Preparing deploy output..." -ForegroundColor Yellow
if (Test-Path $DEPLOY_DIR) { Remove-Item -Recurse -Force $DEPLOY_DIR -ErrorAction SilentlyContinue }
# Verificar que la limpieza fue COMPLETA. En Windows, Remove-Item puede fallar parcialmente
# (archivo bloqueado por el explorador, antivirus, o un handle de Wrangler) y dejar restos.
# Si seguimos con deploy_output sucio, publicamos un sitio con archivos de un build anterior
# mezclados - un deploy sucio NO se ve en pantalla; un abort SI. Por eso abortamos aca.
if (Test-Path $DEPLOY_DIR) {
    Write-Host ""
    Write-Host "  ERROR: no se pudo limpiar deploy_output por completo." -ForegroundColor Red
    Write-Host "  Cierra cualquier ventana del explorador o proceso posicionado en esa carpeta" -ForegroundColor Red
    Write-Host "  y borrala a mano ('rmdir /s /q deploy_output'), luego reintenta el deploy." -ForegroundColor Red
    throw "deploy_output no quedo limpio - abort para no publicar restos de un build anterior"
}
New-Item -ItemType Directory -Path $DEPLOY_DIR | Out-Null

# 3. Copiar landing page al root
Write-Host ""
Write-Host "[3/5] Assembling site structure..." -ForegroundColor Yellow

$webDir = Join-Path $ROOT "web"
$distDir = Join-Path $ROOT "dist"

# Landing page (/) - mibalance.html se copia como index.html para servir en raiz
Copy-Item (Join-Path $webDir "mibalance.html") (Join-Path $DEPLOY_DIR "index.html")
# Landing nutricionistas (/nutricionistas)
$nutriPath = Join-Path $webDir "nutricionistas.html"
if (Test-Path $nutriPath) { Copy-Item $nutriPath (Join-Path $DEPLOY_DIR "nutricionistas.html") }
# Shared CSS
$cssPath = Join-Path $webDir "landing.css"
if (Test-Path $cssPath) { Copy-Item $cssPath (Join-Path $DEPLOY_DIR "landing.css") }
# Legal pages
$privacyPath = Join-Path $webDir "privacidad.html"
if (Test-Path $privacyPath) { Copy-Item $privacyPath (Join-Path $DEPLOY_DIR "privacidad.html") }
$termsPath = Join-Path $webDir "terminos.html"
if (Test-Path $termsPath) { Copy-Item $termsPath (Join-Path $DEPLOY_DIR "terminos.html") }
$termsNutriPath = Join-Path $webDir "terminos-nutricionista.html"
if (Test-Path $termsNutriPath) { Copy-Item $termsNutriPath (Join-Path $DEPLOY_DIR "terminos-nutricionista.html") }
$privNutriPath = Join-Path $webDir "privacidad-nutricionista.html"
if (Test-Path $privNutriPath) { Copy-Item $privNutriPath (Join-Path $DEPLOY_DIR "privacidad-nutricionista.html") }
# FAQ / Ayuda
$ayudaPath = Join-Path $webDir "ayuda.html"
if (Test-Path $ayudaPath) { Copy-Item $ayudaPath (Join-Path $DEPLOY_DIR "ayuda.html") }
# Panel de administracion (/admin) - pagina privada, noindex, NO enlazada desde la landing
$adminPath = Join-Path $webDir "admin.html"
if (Test-Path $adminPath) { Copy-Item $adminPath (Join-Path $DEPLOY_DIR "admin.html") }

# Cloudflare Pages _headers: no-cache on HTML, long cache on hashed assets.
# Without this, the browser cached /suscripcion and showed stale text after a deploy.
$headersPath = Join-Path $webDir "_headers"
if (Test-Path $headersPath) { Copy-Item $headersPath (Join-Path $DEPLOY_DIR "_headers") }

# Suscripcion (Android link-out: minimal page, NOT /app - avoids rotating Whoop tokens)
$suscPath = Join-Path $webDir "suscripcion.html"
if (Test-Path $suscPath) { Copy-Item $suscPath (Join-Path $DEPLOY_DIR "suscripcion.html") }
$suscListoPath = Join-Path $webDir "suscripcion-listo.html"
if (Test-Path $suscListoPath) { Copy-Item $suscListoPath (Join-Path $DEPLOY_DIR "suscripcion-listo.html") }
$logoPath = Join-Path $webDir "logo.png"
if (Test-Path $logoPath) {
    Copy-Item $logoPath (Join-Path $DEPLOY_DIR "logo.png")
}
$iconPath = Join-Path $webDir "icon.png"
if (Test-Path $iconPath) {
    Copy-Item $iconPath (Join-Path $DEPLOY_DIR "icon.png")
}

# App SPA (/app) - Expo web build
$APP_DIR = Join-Path $DEPLOY_DIR "app"
New-Item -ItemType Directory -Path $APP_DIR | Out-Null

# Copiar el build de Expo
Copy-Item (Join-Path $distDir "index.html") (Join-Path $APP_DIR "index.html")
# Derive build number from app.json for cache busting
$appJson = Get-Content (Join-Path $ROOT "app.json") -Raw | ConvertFrom-Json
$buildNum = $appJson.expo.ios.buildNumber
# Patch favicon into app/index.html (with cache bust)
$appIndexPath = Join-Path $APP_DIR "index.html"
$appIndexContent = Get-Content $appIndexPath -Raw
if ($appIndexContent -notmatch 'rel="icon"') {
    $appIndexContent = $appIndexContent -replace '<title>Crescen</title>', '<title>Crescen</title>' + "`n    " + "<link rel=`"icon`" type=`"image/x-icon`" href=`"/favicon.ico?v=$buildNum`" />"
    Set-Content $appIndexPath $appIndexContent
} else {
    # Update existing favicon link with current build number
    $appIndexContent = $appIndexContent -replace 'href="/favicon\.ico[^"]*"', "href=`"/favicon.ico?v=$buildNum`""
    Set-Content $appIndexPath $appIndexContent
}
# Inject apple-touch-icon and manifest if missing
$appIndexContent = Get-Content $appIndexPath -Raw
if ($appIndexContent -notmatch 'apple-touch-icon') {
    $appIndexContent = $appIndexContent -replace '(<link rel="icon"[^>]+>)', "`$1`n    <link rel=`"apple-touch-icon`" href=`"/apple-touch-icon.png?v=$buildNum`" />`n    <link rel=`"manifest`" href=`"/manifest.json`" />"
    Set-Content $appIndexPath $appIndexContent
}

# Copy favicon + web icons
$faviconPath = Join-Path $distDir "favicon.ico"
if (Test-Path $faviconPath) {
    Copy-Item $faviconPath (Join-Path $APP_DIR "favicon.ico")
    Copy-Item $faviconPath (Join-Path $DEPLOY_DIR "favicon.ico")
}
# Apple touch icon, manifest, PWA icons
$webIconFiles = @("apple-touch-icon.png", "icon-192.png", "icon-512.png", "manifest.json")
foreach ($f in $webIconFiles) {
    $srcPath = Join-Path $webDir $f
    if (Test-Path $srcPath) { Copy-Item $srcPath (Join-Path $DEPLOY_DIR $f) }
}

# Copiar _expo (JS bundles) - renamed to 'expo' because Wrangler Pages
# excludes directories starting with _ from static uploads (reserved for functions)
$expoDir = Join-Path $distDir "_expo"
if (Test-Path $expoDir) {
    Copy-Item -Recurse $expoDir (Join-Path $DEPLOY_DIR "expo")
}

# Copiar assets - rename node_modules subdirectory to 'fonts' because
# Wrangler excludes 'node_modules' from uploads by default
$assetsDir = Join-Path $distDir "assets"
if (Test-Path $assetsDir) {
    Copy-Item -Recurse $assetsDir (Join-Path $DEPLOY_DIR "assets")
    # Rename node_modules -> fonts to avoid Wrangler exclusion
    $nmDir = Join-Path (Join-Path $DEPLOY_DIR "assets") "node_modules"
    $fontsDir = Join-Path (Join-Path $DEPLOY_DIR "assets") "fonts"
    if (Test-Path $nmDir) {
        # Idempotente: si un 'fonts' quedo de una corrida anterior (deploy_output sucio),
        # Rename-Item fallaria con "Acceso denegado" porque el destino ya existe. Borrarlo primero.
        if (Test-Path $fontsDir) { Remove-Item -Recurse -Force $fontsDir }
        Rename-Item $nmDir $fontsDir
    }
}

# Patch index.html: update asset paths to match renamed directories
$appIndexPath = Join-Path $APP_DIR "index.html"
$appIndexContent = Get-Content $appIndexPath -Raw
$appIndexContent = $appIndexContent -replace '/_expo/', '/expo/'
Set-Content $appIndexPath $appIndexContent

# Also patch the JS bundle: references to /assets/node_modules/ -> /assets/fonts/
# The bundle is too large to patch directly; instead create a _redirects rule
# No: we'll handle this by adding a redirect for the old path

Write-Host "  OK - Landing -> /" -ForegroundColor Green
Write-Host "  OK - Nutricionistas -> /nutricionistas" -ForegroundColor Green
Write-Host "  OK - CSS -> /landing.css" -ForegroundColor Green
Write-Host "  OK - App SPA -> /app" -ForegroundColor Green

# 4. Crear _redirects para SPA routing
Write-Host ""
Write-Host "[4/5] Creating routing rules..." -ForegroundColor Yellow

$redirectsFile = Join-Path $DEPLOY_DIR "_redirects"
$lines = @(
    "/assets/node_modules/*  /assets/fonts/:splat  200",
    "/app/*  /app/index.html  200",
    "/app/   /app/index.html  200",
    "/app    /app/  301"
)
$lines -join "`n" | Set-Content -Path $redirectsFile -NoNewline

Write-Host "  OK - _redirects created" -ForegroundColor Green

# 5. Deploy a Cloudflare Pages
Write-Host ""
Write-Host "[5/5] Deploying to Cloudflare Pages..." -ForegroundColor Yellow

$env:CLOUDFLARE_API_TOKEN = "cfut_k6jmxE9Df1J0VTctgJQR0G7QETr9sMxRzTnC2her73bc6101"

Push-Location $ROOT
try {
    npx wrangler pages deploy $DEPLOY_DIR --project-name crescen --commit-dirty=true --branch main
    if ($LASTEXITCODE -ne 0) { throw "Wrangler deploy failed" }
} finally {
    Pop-Location
}

Write-Host ""
Write-Host "Deploy complete!" -ForegroundColor Green
Write-Host "   https://crescen.app" -ForegroundColor Cyan
Write-Host "   https://crescen.app/app (SPA)" -ForegroundColor Cyan
Write-Host ""
