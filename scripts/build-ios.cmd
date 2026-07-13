@echo off
echo [Crescen] Configurando para iOS (nttsilva)...
node -e "const fs=require('fs');const f='app.json';const j=JSON.parse(fs.readFileSync(f,'utf8'));j.expo.extra.eas.projectId='f74a27b9-49f8-4118-b265-e086ee364e7e';j.expo.owner='nttsilva';fs.writeFileSync(f,JSON.stringify(j,null,2),'utf8');console.log('OK: app.json -> nttsilva');"
echo.
echo Logueate con nttsilva si no lo estas:
echo   npx eas login
echo.
npx eas build --platform ios --profile production
