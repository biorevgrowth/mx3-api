import { createServer } from "http";
import pg from "pg";

const { Pool } = pg;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: false,
  max: 5,
});

const headers = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function json(res, data, status = 200) {
  res.writeHead(status, headers);
  res.end(JSON.stringify(data));
}

async function parseBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString());
}

const routes = {
  "GET /": (_, res) => { res.writeHead(200, { "Content-Type": "text/plain" }); res.end("MX3 Dashboard API"); },
  "GET /api/health": (_, res) => json(res, { status: "ok" }),

  "GET /api/snapshot": async (_, res) => {
    const { rows } = await pool.query("SELECT * FROM latest_snapshot");
    json(res, rows[0] || null);
  },

  "GET /api/goals": async (_, res) => {
    const year = new Date().getFullYear();
    const { rows } = await pool.query("SELECT * FROM company_goals WHERE year = $1", [year]);
    json(res, rows[0] || { annual_target: 0, q1_target: 0, q2_target: 0, q3_target: 0, q4_target: 0 });
  },

  "POST /api/goals": async (req, res) => {
    const body = await parseBody(req);
    const year = new Date().getFullYear();
    const { rows } = await pool.query(
      `INSERT INTO company_goals (year, annual_target, q1_target, q2_target, q3_target, q4_target, updated_at, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, NOW(), 'dashboard')
       ON CONFLICT (year) DO UPDATE SET
         annual_target = EXCLUDED.annual_target, q1_target = EXCLUDED.q1_target,
         q2_target = EXCLUDED.q2_target, q3_target = EXCLUDED.q3_target,
         q4_target = EXCLUDED.q4_target, updated_at = NOW(), updated_by = 'dashboard'
       RETURNING *`,
      [year, body.annual_target, body.q1_target, body.q2_target, body.q3_target, body.q4_target]
    );
    json(res, rows[0]);
  },

  "GET /api/verticals": async (_, res) => {
    const year = new Date().getFullYear();
    const quarter = Math.ceil((new Date().getMonth() + 1) / 3);
    const { rows } = await pool.query(
      `SELECT vb.vertical_name AS name, vb.revenue_qtd, vb.revenue_ytd, vb.deals_closed_qtd,
         vb.new_customer_deals, vb.existing_customer_deals, vb.strips_per_device,
         COALESCE(g.q${quarter}_target, 0) AS goal_qtd
       FROM latest_vertical_breakdown vb
       LEFT JOIN goals g ON g.vertical_id = vb.vertical_id AND g.year = $1 AND g.region_id IS NULL
       ORDER BY vb.vertical_name`,
      [year]
    );
    json(res, rows);
  },

  "GET /api/regions": async (_, res) => {
    const year = new Date().getFullYear();
    const quarter = Math.ceil((new Date().getMonth() + 1) / 3);
    const { rows } = await pool.query(
      `SELECT rb.region_name AS name, rb.revenue_qtd, rb.deals_closed_qtd AS deals,
         COALESCE(g.q${quarter}_target, 0) AS goal_qtd
       FROM latest_region_breakdown rb
       LEFT JOIN goals g ON g.region_id = rb.region_id AND g.year = $1 AND g.vertical_id IS NULL
       ORDER BY rb.region_name`,
      [year]
    );
    json(res, rows);
  },

  "GET /api/history": async (_, res) => {
    const { rows } = await pool.query(
      `SELECT snapshot_date AS date, revenue_ytd AS revenue, daily_inbound_leads AS leads
       FROM daily_snapshots ORDER BY snapshot_date DESC LIMIT 30`
    );
    json(res, rows.reverse());
  },

  "GET /api/briefing": async (_, res) => {
    const { rows } = await pool.query("SELECT * FROM latest_briefing");
    json(res, rows[0] || null);
  },
};

const server = createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, headers);
    res.end();
    return;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const key = `${req.method} ${url.pathname}`;
  const handler = routes[key];

  if (handler) {
    try {
      await handler(req, res);
    } catch (e) {
      console.error(`Error ${key}:`, e.message);
      json(res, { error: e.message }, 500);
    }
  } else {
    json(res, { error: "Not found" }, 404);
  }
});

const port = process.env.PORT || 3000;
server.listen(port, () => console.log(`MX3 API listening on port ${port}`));
