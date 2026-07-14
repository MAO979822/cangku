const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

// ============ 配置 ============
const PORT = 3000;
const DATA_DIR = path.join(__dirname, 'data');

// ============ 初始化 data 目录 ============
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// ============ CSV 工具函数 ============

/** 获取 CSV 文件完整路径 */
function csvPath(name) {
  return path.join(DATA_DIR, name + '.csv');
}

/** 解析一行 CSV，处理引号包裹的字段 */
function parseCSVLine(line) {
  const fields = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++; // skip escaped quote
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        fields.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
  }
  fields.push(current);
  return fields;
}

/** 将字段值转为 CSV 安全格式（含逗号或引号时用双引号包裹） */
function escapeCSVField(value) {
  const str = String(value ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

/** 读取 CSV 文件，返回对象数组 */
function readCSV(name) {
  const filePath = csvPath(name);
  if (!fs.existsSync(filePath)) return [];
  const content = fs.readFileSync(filePath, 'utf-8');
  // 去除 BOM
  const text = content.charCodeAt(0) === 0xFEFF ? content.slice(1) : content;
  const lines = text.split('\n').filter(line => line.trim() !== '');
  if (lines.length === 0) return [];
  const headers = parseCSVLine(lines[0]);
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const values = parseCSVLine(lines[i]);
    const row = {};
    headers.forEach((h, idx) => {
      row[h.trim()] = (values[idx] || '').trim();
    });
    rows.push(row);
  }
  return rows;
}

/** 写入 CSV 文件（覆盖） */
function writeCSV(name, rows) {
  const filePath = csvPath(name);
  if (rows.length === 0) {
    fs.writeFileSync(filePath, '', 'utf-8');
    return;
  }
  const headers = Object.keys(rows[0]);
  const lines = [headers.map(escapeCSVField).join(',')];
  rows.forEach(row => {
    const values = headers.map(h => escapeCSVField(row[h] ?? ''));
    lines.push(values.join(','));
  });
  fs.writeFileSync(filePath, '﻿' + lines.join('\n') + '\n', 'utf-8');
}

/** 追加一行到 CSV */
function appendCSV(name, row) {
  const rows = readCSV(name);
  rows.push(row);
  writeCSV(name, rows);
}

/** 获取下一个 ID */
function nextId(rows) {
  if (rows.length === 0) return 1;
  const ids = rows.map(r => parseInt(r.id, 10)).filter(n => !isNaN(n));
  return Math.max(...ids, 0) + 1;
}

/** 初始化 CSV 文件（仅当不存在时创建，含表头） */
function initCSV(name, headers) {
  const filePath = csvPath(name);
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, '﻿' + headers.join(',') + '\n', 'utf-8');
  }
}

// 启动时初始化所有 CSV 文件
initCSV('pets', ['id', 'name', 'species', 'breed', 'age', 'notes', 'created_at']);
initCSV('products', ['id', 'name', 'category', 'spec', 'unit', 'alert_threshold', 'created_at']);
initCSV('records', ['id', 'type', 'product_id', 'pet_id', 'quantity', 'date', 'notes']);

// ============ 工具函数 ============

/** 获取当前日期字符串 YYYY-MM-DD */
function today() {
  const d = new Date();
  return d.getFullYear() + '-' +
    String(d.getMonth() + 1).padStart(2, '0') + '-' +
    String(d.getDate()).padStart(2, '0');
}

/** 解析 JSON 请求体 */
function parseBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try { resolve(JSON.parse(body)); }
      catch { resolve(null); }
    });
  });
}

/** 发送 JSON 响应 */
function sendJSON(res, statusCode, data) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify(data, null, 2));
}

/** 发送纯文本错误 */
function sendError(res, statusCode, message) {
  sendJSON(res, statusCode, { error: message });
}

/** 路由匹配工具：匹配 /api/resource/:id 模式 */
function matchRoute(method, pathname, pattern) {
  const parts = pathname.split('/').filter(Boolean);   // ['api', 'pets', '123']
  const patternParts = pattern.split('/').filter(Boolean); // ['api', 'pets', ':id']
  if (parts.length !== patternParts.length) return null;
  const params = {};
  for (let i = 0; i < patternParts.length; i++) {
    if (patternParts[i].startsWith(':')) {
      params[patternParts[i].slice(1)] = parts[i];
    } else if (patternParts[i] !== parts[i]) {
      return null;
    }
  }
  return params;
}

// ============ API 处理函数 ============

// --- 宠物 ---
async function handlePets(req, res, method, pathname) {
  if (method === 'GET' && pathname === '/api/pets') {
    const pets = readCSV('pets');
    return sendJSON(res, 200, pets);
  }
  if (method === 'POST' && pathname === '/api/pets') {
    const body = await parseBody(req);
    if (!body || !body.name) return sendError(res, 400, '宠物名称不能为空');
    const pets = readCSV('pets');
    const pet = {
      id: String(nextId(pets)),
      name: body.name,
      species: body.species || '',
      breed: body.breed || '',
      age: body.age || '',
      notes: body.notes || '',
      created_at: today(),
    };
    appendCSV('pets', pet);
    return sendJSON(res, 201, pet);
  }
  const params = matchRoute(method, pathname, '/api/pets/:id');
  if (params && method === 'DELETE') {
    let pets = readCSV('pets');
    const target = pets.find(p => p.id === params.id);
    if (!target) return sendError(res, 404, '宠物不存在');
    pets = pets.filter(p => p.id !== params.id);
    writeCSV('pets', pets);
    return sendJSON(res, 200, { success: true, deleted: target });
  }
  return null;
}

// --- 商品 ---
async function handleProducts(req, res, method, pathname) {
  if (method === 'GET' && pathname === '/api/products') {
    const products = readCSV('products');
    return sendJSON(res, 200, products);
  }
  if (method === 'POST' && pathname === '/api/products') {
    const body = await parseBody(req);
    if (!body || !body.name) return sendError(res, 400, '商品名称不能为空');
    const products = readCSV('products');
    const product = {
      id: String(nextId(products)),
      name: body.name,
      category: body.category || '',
      spec: body.spec || '',
      unit: body.unit || '',
      alert_threshold: body.alert_threshold || '0',
      created_at: today(),
    };
    appendCSV('products', product);
    return sendJSON(res, 201, product);
  }
  const params = matchRoute(method, pathname, '/api/products/:id');
  if (params && method === 'DELETE') {
    let products = readCSV('products');
    const target = products.find(p => p.id === params.id);
    if (!target) return sendError(res, 404, '商品不存在');
    products = products.filter(p => p.id !== params.id);
    writeCSV('products', products);
    return sendJSON(res, 200, { success: true, deleted: target });
  }
  return null;
}

// --- 出入库记录 ---
async function handleRecords(req, res, method, pathname, query) {
  if (method === 'GET' && pathname === '/api/records') {
    let records = readCSV('records');
    // 支持 ?type=in|out 筛选
    if (query.type && (query.type === 'in' || query.type === 'out')) {
      records = records.filter(r => r.type === query.type);
    }
    // 按日期倒序 + id 倒序
    records.sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      return parseInt(b.id) - parseInt(a.id);
    });
    // 附加宠物和商品名称
    const pets = readCSV('pets');
    const products = readCSV('products');
    const petMap = Object.fromEntries(pets.map(p => [p.id, p.name]));
    const prodMap = Object.fromEntries(products.map(p => [p.id, p.name]));
    records = records.map(r => ({
      ...r,
      pet_name: petMap[r.pet_id] || '(已删除)',
      product_name: prodMap[r.product_id] || '(已删除)',
    }));
    return sendJSON(res, 200, records);
  }
  if (method === 'POST' && pathname === '/api/records') {
    const body = await parseBody(req);
    if (!body || !body.type || !body.product_id || !body.quantity) {
      return sendError(res, 400, '缺少必填字段：type, product_id, quantity');
    }
    if (body.type !== 'in' && body.type !== 'out') {
      return sendError(res, 400, 'type 必须为 in 或 out');
    }
    const quantity = parseFloat(body.quantity);
    if (isNaN(quantity) || quantity <= 0) {
      return sendError(res, 400, '数量必须是正数');
    }

    // 出库时校验库存
    if (body.type === 'out') {
      const products = readCSV('products');
      const records = readCSV('records');
      const product = products.find(p => p.id === body.product_id);
      if (!product) return sendError(res, 404, '商品不存在');

      let stockIn = 0, stockOut = 0;
      records.forEach(r => {
        if (r.product_id === body.product_id) {
          if (r.type === 'in') stockIn += parseFloat(r.quantity);
          else stockOut += parseFloat(r.quantity);
        }
      });
      const current = stockIn - stockOut;
      if (current < quantity) {
        return sendError(res, 400,
          `库存不足！当前 "${product.name}" 剩余 ${current} ${product.unit}，无法出库 ${quantity} ${product.unit}`);
      }
    }

    const records = readCSV('records');
    const record = {
      id: String(nextId(records)),
      type: body.type,
      product_id: body.product_id,
      pet_id: body.pet_id || '',
      quantity: String(quantity),
      date: body.date || today(),
      notes: body.notes || '',
    };
    appendCSV('records', record);
    return sendJSON(res, 201, record);
  }
  return null;
}

// --- 库存查询 ---
async function handleInventory(req, res, method, pathname) {
  if (method === 'GET' && pathname === '/api/inventory') {
    const products = readCSV('products');
    const records = readCSV('records');

    const inventory = products.map(product => {
      let stockIn = 0, stockOut = 0;
      records.forEach(r => {
        if (r.product_id === product.id) {
          if (r.type === 'in') stockIn += parseFloat(r.quantity) || 0;
          else stockOut += parseFloat(r.quantity) || 0;
        }
      });
      const current = stockIn - stockOut;
      const threshold = parseFloat(product.alert_threshold) || 0;
      return {
        product_id: product.id,
        product_name: product.name,
        category: product.category,
        spec: product.spec,
        unit: product.unit,
        alert_threshold: threshold,
        stock_in: stockIn,
        stock_out: stockOut,
        current: current,
        status: current <= 0 ? 'empty' : (current <= threshold ? 'low' : 'ok'),
      };
    });

    return sendJSON(res, 200, inventory);
  }
  return null;
}

// --- 仪表盘 ---
async function handleDashboard(req, res, method, pathname) {
  if (method === 'GET' && pathname === '/api/dashboard') {
    const pets = readCSV('pets');
    const products = readCSV('products');
    const records = readCSV('records');

    // 计算库存预警
    const alerts = [];
    products.forEach(product => {
      let stockIn = 0, stockOut = 0;
      records.forEach(r => {
        if (r.product_id === product.id) {
          if (r.type === 'in') stockIn += parseFloat(r.quantity) || 0;
          else stockOut += parseFloat(r.quantity) || 0;
        }
      });
      const current = stockIn - stockOut;
      const threshold = parseFloat(product.alert_threshold) || 0;
      if (current <= threshold) {
        alerts.push({
          product_id: product.id,
          product_name: product.name,
          category: product.category,
          unit: product.unit,
          current,
          alert_threshold: threshold,
          status: current <= 0 ? '已耗尽' : '即将耗尽',
        });
      }
    });

    // 最近 10 条记录
    const recentRecords = [...records]
      .sort((a, b) => {
        if (a.date !== b.date) return b.date.localeCompare(a.date);
        return parseInt(b.id) - parseInt(a.id);
      })
      .slice(0, 10);

    // 附加名称
    const petMap = Object.fromEntries(pets.map(p => [p.id, p.name]));
    const prodMap = Object.fromEntries(products.map(p => [p.id, p.name]));
    const enriched = recentRecords.map(r => ({
      ...r,
      pet_name: petMap[r.pet_id] || '',
      product_name: prodMap[r.product_id] || '',
    }));

    return sendJSON(res, 200, {
      pet_count: pets.length,
      product_count: products.length,
      record_count: records.length,
      alerts,
      recent_records: enriched,
    });
  }
  return null;
}

// ============ 静态文件托管 ============
function serveStatic(res, filePath, contentType) {
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    res.writeHead(200, { 'Content-Type': contentType + '; charset=utf-8' });
    res.end(content);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
  }
}

// ============ 路由分发 ============
const server = http.createServer(async (req, res) => {
  const parsed = url.parse(req.url, true);
  const pathname = parsed.pathname;
  const method = req.method;

  // CORS 预检
  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    return res.end();
  }

  // 静态文件：首页
  if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    return serveStatic(res, path.join(__dirname, 'index.html'), 'text/html');
  }

  // API 路由：按优先级尝试匹配
  const handlers = [
    () => handlePets(req, res, method, pathname),
    () => handleProducts(req, res, method, pathname),
    () => handleRecords(req, res, method, pathname, parsed.query),
    () => handleInventory(req, res, method, pathname),
    () => handleDashboard(req, res, method, pathname),
  ];

  for (const handler of handlers) {
    const result = await handler();
    if (result !== null) return; // 已处理
  }

  // 未匹配任何路由
  sendError(res, 404, '接口不存在');
});

server.listen(PORT, () => {
  console.log('='.repeat(50));
  console.log('  🐱 宠物粮草 & 罐头库存管理系统');
  console.log('  服务已启动: http://localhost:' + PORT);
  console.log('  按 Ctrl+C 停止服务');
  console.log('='.repeat(50));
});
