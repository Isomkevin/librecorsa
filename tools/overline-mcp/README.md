# Overline's MCP bridge

Lets an AI assistant on your computer (Claude Desktop, or any app that speaks the Model Context Protocol) see your
Overline races and set your next race up, the way you could from the menus. It never drives, never changes a race
under way, and never touches physics, setups or the AI's pace. Nothing leaves your computer.

## Set it up

1. Add the bridge to your assistant. Claude Desktop: Settings, Developer, Edit config, then add

   ```json
   {
     "mcpServers": {
       "overline": { "command": "node", "args": ["C:\\path\\to\\overline\\tools\\overline-mcp\\overline-mcp.mjs"] }
     }
   }
   ```

   (Node 18 or newer; no packages to install.) Restart the assistant.
2. Ask it: "What's my Overline pairing code?" It answers from the bridge's `pairing` tool.
3. In Overline: Settings, Audio, **AI assistant on this computer**. Tick "Let my assistant connect" and type the code.

The code is made each time the assistant starts the bridge; set `OVERLINE_MCP_CODE` in the config's `env` to keep one.
The game connects to `ws://127.0.0.1:47615` (`OVERLINE_MCP_PORT` to change it, and the same port in the game). If your
browser refuses that connection from the website, run the game from the desktop launcher or locally.

## What the assistant can do

| Tool | |
|---|---|
| `pairing` | The pairing code, and whether the game is connected |
| `get_race_state` | In the menus: the race set up. Driving: position, lap, gaps, lap times, fuel, tyres, flags, running order |
| `list_circuits_and_cars` | The circuits and cars this copy lists, with their ids |
| `set_up_race` | Circuit, car, laps, opponents, AI level, weather, time of day: from the menus only, never in a career round or an online room. You start the race |
| `send_radio_message` | A short message on your race engineer's radio while you drive, at most one every 10 seconds |
| `get_driver_profile` | What the Overlord learned about your driving, its mood, your nemesis and its current trial |

`npx tsx scripts/verify/verify-mcp-bridge.ts` runs the bridge and the game's side against each other.
