@echo off
echo [Crescen] Configurando para Android (ignaciomaximilianosilva)...
node -e "const fs=require('fs');const f='app.json';const j=JSON.parse(fs.readFileSync(f,'utf8'));j.expo.extra.eas.projectId='05f1049a-6459-4b66-a030-45203fda2673';j.expo.owner='ignaciomaximilianosilva';fs.writeFileSync(f,JSON.stringify(j,null,2),'utf8');console.log('OK: app.json -> ignaciomaximilianosilva');"
echo.
echo Logueate con ignaciomaximilianosilva si no lo estas:
echo   npx eas login
echo.
npx eas build --platform android --profile production
