@echo off
rem Pi, started by pi-acp for a Bot Light bot (Windows twin of pi-trusted): trust the bots
rem .pi/mcp.json without a prompt. Uses the bundled Pi when installed, else pi on PATH.
set "BUNDLED=%~dp0..\..\node_modules\@earendil-works\pi-coding-agent\dist\bundle\cli.js"
if exist "%BUNDLED%" (
  node "%BUNDLED%" --approve %*
) else (
  pi --approve %*
)
