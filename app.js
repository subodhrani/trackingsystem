/**
 * app.js
 * Complete production-ready Monolithic Location Tracking System.
 * Bundles the REST API, WebSocket Server, Admin Dashboard, and Employee Client Simulator.
 */

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

app.use(express.json());

// In-Memory Database for active tracking sessions and historical routes
const trackingDatabase = {};

// Clean historical records older than 60 days to comply with geolocation data retention rules (HUM220)
const RETENTION_LIMIT_MS = 60 * 24 * 60 * 60 * 1000;
setInterval(() => {
  const cutoff = Date.now() - RETENTION_LIMIT_MS;
  Object.keys(trackingDatabase).forEach((empId) => {
    trackingDatabase[empId].history = trackingDatabase[empId].history.filter(
      (point) => new Date(point.timestamp).getTime() > cutoff
    );
  });
  console.log('Automated compliance data retention cleanup executed successfully.');
}, 24 * 60 * 60 * 1000); // Run once every 24 hours

// API: Receive location updates from field devices
app.post('/api/location', (req, res) => {
  const { employeeId, name, latitude, longitude, batteryLevel, speed } = req.body;

  if (!employeeId || latitude === undefined || longitude === undefined) {
    return res.status(400).json({ error: 'Missing parameter specs: employeeId, latitude, longitude' });
  }

  const payload = {
    latitude: parseFloat(latitude),
    longitude: parseFloat(longitude),
    batteryLevel: batteryLevel !== undefined ? parseInt(batteryLevel) : 100,
    speed: speed !== undefined ? parseFloat(speed) : 0,
    timestamp: new Date().toISOString()
  };

  if (!trackingDatabase[employeeId]) {
    trackingDatabase[employeeId] = {
      employeeId,
      name: name || `Employee ${employeeId}`,
      latest: {},
      history: []
    };
  }

  trackingDatabase[employeeId].latest = payload;
  trackingDatabase[employeeId].history.push(payload);

  // Broadcast the telemetry real-time to active admin screens
  io.emit('telemetry_update', {
    employeeId,
    name: trackingDatabase[employeeId].name,
    latest: payload
  });

  return res.status(200).json({ success: true });
});

// API: Get active tracking list
app.get('/api/employees', (req, res) => {
  const activeList = Object.keys(trackingDatabase).map(id => ({
    employeeId: id,
    name: trackingDatabase[id].name,
    latest: trackingDatabase[id].latest
  }));
  return res.json(activeList);
});

// API: Get history details for mapping route playback
app.get('/api/history/:employeeId', (req, res) => {
  const data = trackingDatabase[req.params.employeeId];
  if (!data) return res.status(404).json({ error: 'Device record not found' });
  return res.json(data);
});

// Route: Serve Admin Web Map Dashboard
app.get('/admin', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Admin Multi-Employee Tracking Control Panel</title>
      <script src="https://cdn.tailwindcss.com"></script>
      <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
      <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
      <script src="/socket.io/socket.io.js"></script>
    </head>
    <body class="bg-slate-900 text-slate-100 flex flex-col h-screen overflow-hidden">
      <header class="bg-slate-800 border-b border-slate-700 px-6 py-4 flex justify-between items-center">
        <div>
          <h1 class="text-xl font-bold text-indigo-400">Field Operations Dashboard</h1>
          <p class="text-xs text-slate-400">Monitoring all active personnel live on-field</p>
        </div>
        <div id="status" class="px-3 py-1 bg-amber-500/20 text-amber-400 text-xs font-semibold rounded-full animate-pulse">
          Connecting Server...
        </div>
      </header>
      <div class="flex flex-1 overflow-hidden">
        <aside class="w-80 bg-slate-800 border-r border-slate-700 flex flex-col p-4 gap-4 overflow-y-auto">
          <h2 class="text-xs font-bold text-slate-400 uppercase tracking-wider">Active Staff</h2>
          <div id="staff-list" class="flex flex-col gap-2"></div>
          <div id="controls" class="border-t border-slate-700 pt-4 hidden">
            <button onclick="drawRoute()" class="w-full bg-indigo-600 hover:bg-indigo-700 text-white text-sm py-2 rounded-lg font-semibold transition-all">Draw Path History</button>
            <button onclick="clearRoute()" class="w-full mt-2 bg-slate-700 hover:bg-slate-600 text-slate-300 text-sm py-2 rounded-lg font-semibold transition-all">Clear Path</button>
          </div>
        </aside>
        <main class="flex-1" id="map"></main>
      </div>
      <script>
        let map, socket;
        let markers = {};
        let activeLine = null;
        let selectedId = null;

        map = L.map('map').setView([20.5937, 78.9629], 5);
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png').addTo(map);

        socket = io();
        socket.on('connect', () => {
          const status = document.getElementById('status');
          status.textContent = 'SYSTEM ACTIVE';
          status.className = "px-3 py-1 bg-emerald-500/20 text-emerald-400 text-xs font-semibold rounded-full";
          fetchEmployees();
        });

        async function fetchEmployees() {
          const res = await fetch('/api/employees');
          const data = await res.json();
          data.forEach(updateUI);
        }

        socket.on('telemetry_update', updateUI);

        function updateUI(emp) {
          if (!emp.latest || !emp.latest.latitude) return;
          const coords = [emp.latest.latitude, emp.latest.longitude];
          
          if (markers[emp.employeeId]) {
            markers[emp.employeeId].setLatLng(coords);
          } else {
            markers[emp.employeeId] = L.marker(coords).addTo(map)
              .bindPopup('<b>'+emp.name+'</b><br>Speed: '+emp.latest.speed+' km/h<br>Battery: '+emp.latest.batteryLevel+'%');
          }

          let card = document.getElementById('card-' + emp.employeeId);
          if (!card) {
            card = document.createElement('div');
            card.id = 'card-' + emp.employeeId;
            card.className = "p-3 bg-slate-700/50 border border-slate-600 rounded-lg cursor-pointer hover:border-indigo-500 transition-all";
            card.onclick = () => selectStaff(emp.employeeId);
            document.getElementById('staff-list').appendChild(card);
          }
          card.innerHTML = '<div><b>'+emp.name+'</b></div><div class="text-xs text-slate-400">Battery: '+emp.latest.batteryLevel+'% | '+emp.latest.speed+' km/h</div>';
        }

        function selectStaff(id) {
          selectedId = id;
          document.querySelectorAll('#staff-list > div').forEach(c => c.classList.remove('border-indigo-500', 'bg-slate-700'));
          document.getElementById('card-' + id).classList.add('border-indigo-500', 'bg-slate-700');
          document.getElementById('controls').classList.remove('hidden');
          map.setView(markers[id].getLatLng(), 15);
          markers[id].openPopup();
        }

        async function drawRoute() {
          const res = await fetch('/api/history/' + selectedId);
          const data = await res.json();
          if (!data.history || data.history.length === 0) return;
          clearRoute();
          const points = data.history.map(p => [p.latitude, p.longitude]);
          activeLine = L.polyline(points, { color: '#6366f1', weight: 4 }).addTo(map);
          map.fitBounds(activeLine.getBounds());
        }

        function clearRoute() {
          if (activeLine) { map.removeLayer(activeLine); activeLine = null; }
        }
      </script>
    </body>
    </html>
  `);
});

// Route: Serve Client/Employee GPS Transmitter Simulator
app.get('/client', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Employee GPS Transmitter Panel</title>
      <script src="https://cdn.tailwindcss.com"></script>
    </head>
    <body class="bg-slate-950 text-slate-100 flex flex-col justify-center items-center min-h-screen p-6">
      <div class="bg-slate-900 border border-slate-800 p-6 rounded-2xl shadow-2xl max-w-sm w-full">
        <h1 class="text-lg font-bold text-center text-indigo-400 mb-6">Transmit Live Geolocation</h1>
        <div class="flex flex-col gap-4">
          <div>
            <label class="block text-xs font-semibold text-slate-500 mb-1 uppercase">Allocated ID</label>
            <input type="text" id="id" class="w-full bg-slate-800 border border-slate-700 px-3 py-2 rounded-lg text-sm text-slate-100 focus:outline-none focus:border-indigo-500" value="EMP_101">
          </div>
          <div>
            <label class="block text-xs font-semibold text-slate-500 mb-1 uppercase">Full Name</label>
            <input type="text" id="name" class="w-full bg-slate-800 border border-slate-700 px-3 py-2 rounded-lg text-sm text-slate-100 focus:outline-none focus:border-indigo-500" value="Worker Name">
          </div>
          <button onclick="toggleDuty(this)" class="w-full py-3 bg-indigo-600 hover:bg-indigo-700 font-bold text-sm rounded-lg shadow-lg transition-all">
            Start Shift (Turn GPS ON)
          </button>
          <div id="stats" class="hidden text-xs bg-slate-800 p-3 rounded-lg border border-slate-700 flex flex-col gap-1 text-slate-400">
            <div>Latitude: <span id="lat" class="text-slate-100">0</span></div>
            <div>Longitude: <span id="lon" class="text-slate-100">0</span></div>
            <div>Speed: <span id="speed" class="text-slate-100">0</span> km/h</div>
          </div>
        </div>
      </div>
      <script>
        let interval = null;
        let dutyActive = false;

        function toggleDuty(btn) {
          if (!dutyActive) {
            if (!navigator.geolocation) return alert('GPS not supported');
            dutyActive = true;
            btn.textContent = 'End Shift (Turn GPS OFF)';
            btn.className = "w-full py-3 bg-rose-600 hover:bg-rose-700 font-bold text-sm rounded-lg shadow-lg transition-all";
            document.getElementById('stats').classList.remove('hidden');
            sendLoc();
            interval = setInterval(sendLoc, 4000);
          } else {
            dutyActive = false;
            btn.textContent = 'Start Shift (Turn GPS ON)';
            btn.className = "w-full py-3 bg-indigo-600 hover:bg-indigo-700 font-bold text-sm rounded-lg shadow-lg transition-all";
            document.getElementById('stats').classList.add('hidden');
            clearInterval(interval);
          }
        }

        function sendLoc() {
          navigator.geolocation.getCurrentPosition(async (pos) => {
            const lat = pos.coords.latitude;
            const lon = pos.coords.longitude;
            const spd = pos.coords.speed ? Math.round(pos.coords.speed * 3.6) : 0;
            
            document.getElementById('lat').textContent = lat.toFixed(5);
            document.getElementById('lon').textContent = lon.toFixed(5);
            document.getElementById('speed').textContent = spd;

            await fetch('/api/location', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                employeeId: document.getElementById('id').value,
                name: document.getElementById('name').value,
                latitude: lat,
                longitude: lon,
                speed: spd,
                batteryLevel: 95
              })
            });
          });
        }
      </script>
    </body>
    </html>
  `);
});

// Start application
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Tracking application operational on port ${PORT}`);
  console.log(`Admin Dashboard: http://localhost:${PORT}/admin`);
  console.log(`Employee Simulator Client: http://localhost:${PORT}/client`);
});
