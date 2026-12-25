@echo off
echo Warming Next.js dev cache...
timeout /t 3 /nobreak >nul

curl -s -o nul http://localhost:3000/
curl -s -o nul http://localhost:3000/studio
curl -s -o nul http://localhost:3000/studio/library
curl -s -o nul http://localhost:3000/studio/voices
curl -s -o nul http://localhost:3000/studio/background-sounds
curl -s -o nul http://localhost:3000/referrals
curl -s -o nul http://localhost:3000/contact
curl -s -o nul http://localhost:3000/reset-password
curl -s -o nul http://localhost:3000/terms
curl -s -o nul http://localhost:3000/privacy
curl -s -o nul http://localhost:3000/acceptable-use
curl -s -o nul http://localhost:3000/admin
curl -s -o nul http://localhost:3000/admin/voices
curl -s -o nul http://localhost:3000/admin/operations
curl -s -o nul http://localhost:3000/admin/environment
curl -s -o nul http://localhost:3000/admin/vps

echo Done — all pages compiled.
