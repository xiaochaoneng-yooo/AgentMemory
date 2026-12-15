@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js 24.2 or later first. & exit /b 1)
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>24 || a===24 && b>=2 ? 0:1)" || (echo Node.js 24.2 or later is required. & exit /b 1)
call npm ci --ignore-scripts --no-audit --no-fund || exit /b 1
call npm test || exit /b 1
echo AgentMemory base installation verified. Run npm run preview to try the local panel.
