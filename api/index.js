// Vercel Function entry: export the Express + Socket.IO http.Server (WebSockets on Fluid Compute).
module.exports = require('../server/index.js').server;
