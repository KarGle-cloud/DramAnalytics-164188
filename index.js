const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// Serve static files from the 'public' directory
app.use(express.static(path.join(__dirname, 'public')));

// Parse and hold the whisky dataset in memory
let whiskies = [];
const flavorKeys = [
  'Body', 'Sweetness', 'Smoky', 'Medicinal', 'Tobacco', 
  'Honey', 'Spicy', 'Winey', 'Nutty', 'Malty', 'Fruity', 'Floral'
];

function loadDataset() {
  try {
    const csvPath = path.join(__dirname, 'whisky.csv');
    if (!fs.existsSync(csvPath)) {
      console.error('Error: whisky.csv not found at:', csvPath);
      return;
    }

    const fileContent = fs.readFileSync(csvPath, 'utf8');
    const lines = fileContent.split(/\r?\n/).filter(line => line.trim().length > 0);
    if (lines.length < 2) {
      console.error('Error: whisky.csv is empty or malformed.');
      return;
    }

    const headers = lines[0].split(',').map(h => h.trim());
    
    whiskies = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',').map(c => c.trim());
      if (cols.length < headers.length) continue;

      const whisky = {};
      headers.forEach((header, index) => {
        whisky[header] = cols[index];
      });

      // Parse numerical flavor attributes (0-4)
      flavorKeys.forEach(key => {
        whisky[key] = parseInt(whisky[key], 10) || 0;
      });

      // Parse coordinates & UTM values
      whisky.Lat = parseFloat(whisky.Lat) || 0;
      whisky.Lon = parseFloat(whisky.Lon) || 0;
      whisky.LatitudeUTM = parseInt(whisky.LatitudeUTM, 10) || 0;
      whisky.LongitudeUTM = parseInt(whisky.LongitudeUTM, 10) || 0;

      whiskies.push(whisky);
    }
    console.log(`Successfully loaded and parsed ${whiskies.length} whiskies from whisky.csv.`);
  } catch (error) {
    console.error('Failed to load dataset:', error);
  }
}

// Load dataset on boot
loadDataset();

// Helper to compute Euclidean distance between two whiskies
function getEuclideanDistance(w1, w2) {
  let sumSqDiff = 0;
  flavorKeys.forEach(key => {
    const diff = w1[key] - w2[key];
    sumSqDiff += diff * diff;
  });
  return Math.sqrt(sumSqDiff);
}

// --- API Endpoints ---

// 1. GET /api/whiskies - List all whiskies (with filtering & search)
app.get('/api/whiskies', (req, res) => {
  const { region, search } = req.query;
  let filtered = [...whiskies];

  if (region && region.toLowerCase() !== 'all') {
    filtered = filtered.filter(w => w.Region.toLowerCase() === region.toLowerCase());
  }

  if (search) {
    const q = search.toLowerCase();
    filtered = filtered.filter(w => w.Distillery.toLowerCase().includes(q));
  }

  res.json(filtered);
});

// 2. GET /api/whiskies/:name - Retrieve details for a single whisky
app.get('/api/whiskies/:name', (req, res) => {
  const name = req.params.name.toLowerCase();
  const whisky = whiskies.find(w => w.Distillery.toLowerCase() === name);
  
  if (!whisky) {
    return res.status(404).json({ error: `Whisky with name '${req.params.name}' not found.` });
  }
  res.json(whisky);
});

// 3. GET /api/whiskies/:name/recommendations - Recommends top 5 similar whiskies
app.get('/api/whiskies/:name/recommendations', (req, res) => {
  const name = req.params.name.toLowerCase();
  const target = whiskies.find(w => w.Distillery.toLowerCase() === name);

  if (!target) {
    return res.status(404).json({ error: `Whisky with name '${req.params.name}' not found.` });
  }

  // Calculate Euclidean distances to all other whiskies
  const distances = whiskies
    .filter(w => w.Distillery.toLowerCase() !== name) // exclude itself
    .map(w => {
      const dist = getEuclideanDistance(target, w);
      // Max possible distance is sqrt(12 * (4-0)^2) = sqrt(192) = 13.856
      const similarityPercentage = Math.round((1 - (dist / Math.sqrt(192))) * 100);
      return {
        distillery: w.Distillery,
        region: w.Region,
        distance: parseFloat(dist.toFixed(3)),
        matchScore: similarityPercentage,
        flavors: flavorKeys.reduce((acc, key) => { acc[key] = w[key]; return acc; }, {})
      };
    });

  // Sort by distance (ascending) and take top 5
  distances.sort((a, b) => a.distance - b.distance);
  res.json(distances.slice(0, 5));
});

// 4. GET /api/stats - Analytical stats (averages by region, global stats)
app.get('/api/stats', (req, res) => {
  // Group by region and get counts
  const regionCounts = {};
  const regionalAverages = {};
  const globalAverages = {};

  // Initialize accumulators
  const regions = [...new Set(whiskies.map(w => w.Region))];
  regions.forEach(r => {
    regionCounts[r] = 0;
    regionalAverages[r] = flavorKeys.reduce((acc, key) => { acc[key] = 0; return acc; }, {});
  });
  flavorKeys.forEach(key => { globalAverages[key] = 0; });

  // Sum up profiles
  whiskies.forEach(w => {
    const r = w.Region;
    regionCounts[r] += 1;
    flavorKeys.forEach(key => {
      regionalAverages[r][key] += w[key];
      globalAverages[key] += w[key];
    });
  });

  // Calculate averages
  regions.forEach(r => {
    const count = regionCounts[r];
    flavorKeys.forEach(key => {
      regionalAverages[r][key] = parseFloat((regionalAverages[r][key] / count).toFixed(2));
    });
  });

  flavorKeys.forEach(key => {
    globalAverages[key] = parseFloat((globalAverages[key] / whiskies.length).toFixed(2));
  });

  res.json({
    totalWhiskies: whiskies.length,
    regionCounts,
    regionalAverages,
    globalAverages,
    flavorKeys
  });
});

app.listen(PORT, () => {
  console.log(`DramAnalytics server running at http://localhost:${PORT}`);
});
