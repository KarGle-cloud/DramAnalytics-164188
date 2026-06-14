// Client-Side Application State
let whiskies = [];
let selectedWhisky = null;
let stats = null;
let activeTab = 'explore';

const filters = {
  region: 'all',
  search: ''
};

const sort = {
  key: 'Distillery',
  order: 'asc'
};

const pagination = {
  page: 1,
  limit: 10
};

// Chart & Map instances
let map = null;
let markersGroup = null;
const markers = {}; // distillery name -> marker object
const charts = {
  radar: null,
  comparison: null,
  scatter: null,
  regionDist: null
};

// 12 Flavor Dimensions
const flavorKeys = [
  'Body', 'Sweetness', 'Smoky', 'Medicinal', 'Tobacco', 
  'Honey', 'Spicy', 'Winey', 'Nutty', 'Malty', 'Fruity', 'Floral'
];

document.addEventListener('DOMContentLoaded', () => {
  initTabs();
  initMap();
  loadData();
  setupEventListeners();
});

// --- Tab Navigation Setup ---
function initTabs() {
  const tabs = document.querySelectorAll('.tab-btn');
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      tabs.forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
      
      tab.classList.add('active');
      const targetView = tab.getAttribute('data-tab');
      document.getElementById(`${targetView}-view`).classList.add('active');
      activeTab = targetView;

      // Invalidate Map size when switching tabs (Leaflet requirement)
      if (activeTab === 'explore' && map) {
        setTimeout(() => map.invalidateSize(), 100);
      }
    });
  });
}

// --- Leaflet Map Setup ---
function initMap() {
  // Center on Scotland
  map = L.map('map', {
    zoomControl: true,
    minZoom: 5,
    maxZoom: 12
  }).setView([57.2, -4.2], 6.5);

  // Use OpenStreetMap tile layer (dark theme styled in CSS)
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);

  markersGroup = L.layerGroup().addTo(map);
}

// --- Data Fetching ---
async function loadData() {
  try {
    const [whiskiesRes, statsRes] = await Promise.all([
      fetch('/api/whiskies'),
      fetch('/api/stats')
    ]);

    whiskies = await whiskiesRes.json();
    stats = await statsRes.json();

    // Populate distillery search autocomplete
    populateSearchDropdown();

    // Render static charts (e.g. Region Distribution)
    renderRegionDistributionChart();

    // Set initial selection
    if (whiskies.length > 0) {
      // Find Aberlour or Aberfeldy as initial selection, otherwise first row
      const initial = whiskies.find(w => w.Distillery === 'Aberlour') || whiskies[0];
      selectWhisky(initial.Distillery);
    }

    // Initial table draw and scatter plot
    updateDashboard();
  } catch (error) {
    console.error('Failed to load dashboard data:', error);
  }
}

// Populate autocomplete search select option
function populateSearchDropdown() {
  const select = document.getElementById('whisky-select');
  select.innerHTML = '<option value="" disabled selected>Select a whisky to explore...</option>';
  
  // Sort alphabetically
  const sorted = [...whiskies].sort((a, b) => a.Distillery.localeCompare(b.Distillery));
  sorted.forEach(w => {
    const opt = document.createElement('option');
    opt.value = w.Distillery;
    opt.textContent = `${w.Distillery} (${w.Region})`;
    select.appendChild(opt);
  });
}

// --- Event Listeners Setup ---
function setupEventListeners() {
  // Dropdown search select
  document.getElementById('whisky-select').addEventListener('change', (e) => {
    if (e.target.value) {
      selectWhisky(e.target.value);
    }
  });

  // Region filter dropdowns (linked together)
  const regionSelect = document.getElementById('region-filter');
  const regionTableSelect = document.getElementById('region-filter-table');

  regionSelect.addEventListener('change', (e) => {
    filters.region = e.target.value;
    regionTableSelect.value = e.target.value;
    pagination.page = 1;
    updateDashboard();
  });

  regionTableSelect.addEventListener('change', (e) => {
    filters.region = e.target.value;
    regionSelect.value = e.target.value;
    pagination.page = 1;
    updateDashboard();
  });

  // Table search input
  document.getElementById('table-search').addEventListener('input', (e) => {
    filters.search = e.target.value;
    pagination.page = 1;
    updateDashboard();
  });

  // Scatter Plot Axes Select
  document.getElementById('scatter-x').addEventListener('change', () => {
    renderScatterPlot();
  });
  document.getElementById('scatter-y').addEventListener('change', () => {
    renderScatterPlot();
  });

  // Sorting columns in datatable
  document.querySelectorAll('.whisky-table th[data-sort]').forEach(th => {
    th.addEventListener('click', () => {
      const key = th.getAttribute('data-sort');
      if (sort.key === key) {
        sort.order = sort.order === 'asc' ? 'desc' : 'asc';
      } else {
        sort.key = key;
        sort.order = 'asc';
      }
      updateDashboard();
    });
  });
}

// --- Selection Logic (Triggers Changes across Components) ---
async function selectWhisky(name) {
  const whisky = whiskies.find(w => w.Distillery.toLowerCase() === name.toLowerCase());
  if (!whisky) return;

  selectedWhisky = whisky;

  // 1. Update selection dropdown
  const select = document.getElementById('whisky-select');
  select.value = whisky.Distillery;

  // 2. Update summary headers / cards
  document.querySelectorAll('.selected-name').forEach(el => el.textContent = whisky.Distillery);
  document.querySelectorAll('.selected-region').forEach(el => el.textContent = whisky.Region);
  document.querySelectorAll('.selected-postcode').forEach(el => el.textContent = whisky.Postcode || 'N/A');

  // 3. Highlight row in Datatable
  highlightTableRow(whisky.Distillery);

  // 4. Update Map (Pan to distillery and open popup)
  if (map && markers[whisky.Distillery]) {
    const marker = markers[whisky.Distillery];
    
    // Reset all markers to standard style, set current one to active
    Object.values(markers).forEach(m => {
      m.getElement()?.classList.remove('active');
    });

    marker.getElement()?.classList.add('active');
    map.setView([whisky.Lat, whisky.Lon], 9, { animate: true });
    marker.openPopup();
  }

  // 5. Update Flavor Charts
  renderRadarChart(whisky);
  renderComparisonChart(whisky);

  // 6. Fetch recommendations from server similarity engine
  try {
    const res = await fetch(`/api/whiskies/${encodeURIComponent(whisky.Distillery)}/recommendations`);
    const recs = await res.json();
    renderRecommendations(recs);
  } catch (err) {
    console.error('Failed to load recommendations:', err);
  }

  // 7. Update Scatter Plot highlights
  if (charts.scatter) {
    renderScatterPlot();
  }
}

// Highlight the selected row in the table
function highlightTableRow(name) {
  const rows = document.querySelectorAll('.whisky-table tbody tr');
  rows.forEach(row => {
    if (row.getAttribute('data-name') === name) {
      row.classList.add('selected');
    } else {
      row.classList.remove('selected');
    }
  });
}

// --- Render Visualizations ---

// 1. Radar Chart (selected whisky flavor scores)
function renderRadarChart(whisky) {
  const ctx = document.getElementById('radarChart').getContext('2d');

  const data = flavorKeys.map(key => whisky[key]);

  if (charts.radar) {
    charts.radar.data.datasets[0].label = whisky.Distillery;
    charts.radar.data.datasets[0].data = data;
    charts.radar.update();
    return;
  }

  charts.radar = new Chart(ctx, {
    type: 'radar',
    data: {
      labels: flavorKeys,
      datasets: [{
        label: whisky.Distillery,
        data: data,
        backgroundColor: 'rgba(226, 160, 20, 0.2)',
        borderColor: '#e2a014',
        borderWidth: 2,
        pointBackgroundColor: '#e2a014',
        pointBorderColor: '#fff',
        pointHoverBackgroundColor: '#fff',
        pointHoverBorderColor: '#e2a014'
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          labels: { color: '#f8fafc', font: { family: 'Outfit', size: 12 } }
        }
      },
      scales: {
        r: {
          angleLines: { color: 'rgba(255, 255, 255, 0.1)' },
          grid: { color: 'rgba(255, 255, 255, 0.1)' },
          pointLabels: { color: '#94a3b8', font: { family: 'Outfit', size: 10 } },
          ticks: {
            backdropColor: 'transparent',
            color: '#64748b',
            stepSize: 1,
            font: { size: 9 }
          },
          min: 0,
          max: 4
        }
      }
    }
  });
}

// 2. Regional Average Comparison Chart (horizontal bar chart)
function renderComparisonChart(whisky) {
  const ctx = document.getElementById('comparisonChart').getContext('2d');
  
  // Selected whisky flavors
  const selectedData = flavorKeys.map(key => whisky[key]);
  
  // Regional average flavors
  const regAvg = stats.regionalAverages[whisky.Region] || {};
  const regionalAvgData = flavorKeys.map(key => regAvg[key] || 0);

  if (charts.comparison) {
    charts.comparison.data.datasets[0].label = `${whisky.Distillery}`;
    charts.comparison.data.datasets[0].data = selectedData;
    charts.comparison.data.datasets[1].label = `${whisky.Region} Average`;
    charts.comparison.data.datasets[1].data = regionalAvgData;
    charts.comparison.update();
    return;
  }

  charts.comparison = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: flavorKeys,
      datasets: [
        {
          label: `${whisky.Distillery}`,
          data: selectedData,
          backgroundColor: '#e2a014',
          borderRadius: 4
        },
        {
          label: `${whisky.Region} Average`,
          data: regionalAvgData,
          backgroundColor: 'rgba(255, 255, 255, 0.25)',
          borderRadius: 4
        }
      ]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          labels: { color: '#f8fafc', font: { family: 'Outfit', size: 11 } }
        }
      },
      scales: {
        x: {
          grid: { color: 'rgba(255, 255, 255, 0.05)' },
          ticks: { color: '#94a3b8' },
          min: 0,
          max: 4
        },
        y: {
          grid: { display: false },
          ticks: { color: '#94a3b8', font: { family: 'Outfit', size: 10 } }
        }
      }
    }
  });
}

// 3. Recommended Cards rendering
function renderRecommendations(recs) {
  const grid = document.getElementById('recommendations-grid');
  grid.innerHTML = '';

  recs.forEach(rec => {
    const card = document.createElement('div');
    card.className = `rec-card ${selectedWhisky && selectedWhisky.Distillery === rec.distillery ? 'active-match' : ''}`;
    
    // Pick top 3 signature flavors (score >= 3)
    const signature = Object.entries(rec.flavors)
      .filter(([_, val]) => val >= 3)
      .slice(0, 3)
      .map(([key, _]) => key);

    card.innerHTML = `
      <div class="rec-card-header">
        <h4 title="${rec.distillery}">${rec.distillery}</h4>
        <span class="match-badge">${rec.matchScore}% Match</span>
      </div>
      <div class="rec-card-body">
        <p><i class="fa-solid fa-location-dot" style="margin-right: 4px; color: var(--accent-gold);"></i> ${rec.region}</p>
        <div class="rec-flavors">
          ${signature.map(f => `<span class="rec-flavor-tag">${f}</span>`).join('')}
          ${signature.length === 0 ? '<span class="rec-flavor-tag">Balanced</span>' : ''}
        </div>
      </div>
    `;

    // Click handler to select recommended whisky
    card.addEventListener('click', () => {
      selectWhisky(rec.distillery);
    });

    grid.appendChild(card);
  });
}

// 4. Bivariate Scatter Plot
function renderScatterPlot() {
  const ctx = document.getElementById('scatterPlot').getContext('2d');
  const xKey = document.getElementById('scatter-x').value;
  const yKey = document.getElementById('scatter-y').value;

  // Filtered dataset
  let filtered = [...whiskies];
  if (filters.region !== 'all') {
    filtered = filtered.filter(w => w.Region.toLowerCase() === filters.region.toLowerCase());
  }
  if (filters.search) {
    const q = filters.search.toLowerCase();
    filtered = filtered.filter(w => w.Distillery.toLowerCase().includes(q));
  }

  // Create data points
  const points = filtered.map(w => {
    const isSelected = selectedWhisky && selectedWhisky.Distillery === w.Distillery;
    return {
      x: w[xKey],
      y: w[yKey],
      name: w.Distillery,
      region: w.Region,
      isSelected: isSelected
    };
  });

  // Set colors dynamically (selected is bright gold/orange, active region is yellow/amber, non-selected is translucent)
  const pointColors = points.map(p => p.isSelected ? '#ff5722' : '#e2a014');
  const pointSizes = points.map(p => p.isSelected ? 10 : 6);
  const pointBorder = points.map(p => p.isSelected ? '#ffffff' : 'transparent');
  const pointBorderWidth = points.map(p => p.isSelected ? 2 : 0);

  if (charts.scatter) {
    charts.scatter.data.datasets[0].data = points;
    charts.scatter.data.datasets[0].backgroundColor = pointColors;
    charts.scatter.data.datasets[0].pointRadius = pointSizes;
    charts.scatter.data.datasets[0].pointHoverRadius = pointSizes.map(s => s + 2);
    charts.scatter.data.datasets[0].borderColor = pointBorder;
    charts.scatter.data.datasets[0].borderWidth = pointBorderWidth;
    
    // Update labels
    charts.scatter.options.scales.x.title.text = xKey;
    charts.scatter.options.scales.y.title.text = yKey;
    charts.scatter.update();
    return;
  }

  charts.scatter = new Chart(ctx, {
    type: 'scatter',
    data: {
      datasets: [{
        label: 'Whiskies',
        data: points,
        backgroundColor: pointColors,
        pointRadius: pointSizes,
        pointHoverRadius: 12,
        borderColor: pointBorder,
        borderWidth: pointBorderWidth
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: function(context) {
              const p = context.raw;
              return `${p.name} (${p.region}) | ${xKey}: ${p.x}, ${yKey}: ${p.y}`;
            }
          }
        }
      },
      // Interaction selection triggers change in other components
      onClick: (e, elements) => {
        if (elements && elements.length > 0) {
          const index = elements[0].index;
          const dataPoint = charts.scatter.data.datasets[0].data[index];
          selectWhisky(dataPoint.name);
        }
      },
      scales: {
        x: {
          grid: { color: 'rgba(255, 255, 255, 0.05)' },
          ticks: { color: '#94a3b8', stepSize: 1 },
          title: { display: true, text: xKey, color: '#f8fafc', font: { family: 'Outfit', size: 12 } },
          min: -0.2,
          max: 4.2
        },
        y: {
          grid: { color: 'rgba(255, 255, 255, 0.05)' },
          ticks: { color: '#94a3b8', stepSize: 1 },
          title: { display: true, text: yKey, color: '#f8fafc', font: { family: 'Outfit', size: 12 } },
          min: -0.2,
          max: 4.2
        }
      }
    }
  });
}

// 5. Region Distribution Chart (Analytics view, acts as a filter)
function renderRegionDistributionChart() {
  if (!stats) return;
  const ctx = document.getElementById('regionChart').getContext('2d');
  
  const labels = Object.keys(stats.regionCounts);
  const data = Object.values(stats.regionCounts);

  charts.regionDist = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: labels,
      datasets: [{
        data: data,
        backgroundColor: [
          '#e2a014',
          'rgba(226, 160, 20, 0.8)',
          'rgba(226, 160, 20, 0.6)',
          'rgba(226, 160, 20, 0.4)'
        ],
        borderRadius: 6,
        borderWidth: 0
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false }
      },
      // Click a bar to filter across dashboard
      onClick: (e, elements) => {
        if (elements && elements.length > 0) {
          const index = elements[0].index;
          const regionLabel = labels[index];
          
          // Apply region filter
          filters.region = regionLabel;
          document.getElementById('region-filter').value = regionLabel;
          document.getElementById('region-filter-table').value = regionLabel;
          pagination.page = 1;
          
          updateDashboard();
          
          // Highlight active tab and switch to explore
          document.querySelector('.tab-btn[data-tab="explore"]').click();
        }
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: '#94a3b8', font: { family: 'Outfit', size: 11 } }
        },
        y: {
          grid: { color: 'rgba(255, 255, 255, 0.05)' },
          ticks: { color: '#94a3b8' }
        }
      }
    }
  });
}

// --- Map Markers Updates ---
function updateMapMarkers(filteredWhiskies) {
  if (!markersGroup) return;

  // Clear both the layer group and the markers dictionary
  markersGroup.clearLayers();
  Object.keys(markers).forEach(k => delete markers[k]);
  
  filteredWhiskies.forEach(w => {
    // Check for valid lat/lon
    if (!w.Lat || !w.Lon) return;

    // Create marker with custom styling
    const marker = L.marker([w.Lat, w.Lon], {
      icon: L.divIcon({
        className: 'custom-map-marker',
        iconSize: [12, 12],
        iconAnchor: [6, 6]
      })
    });

    // Store in dictionary
    markers[w.Distillery] = marker;

    // Setup interactive popup
    const popupContent = `
      <div>
        <h4>${w.Distillery}</h4>
        <p><i class="fa-solid fa-wine-bottle" style="color: var(--accent-gold);"></i> Region: <b>${w.Region}</b></p>
        <p>Postcode: ${w.Postcode}</p>
        <button onclick="selectWhisky('${w.Distillery.replace(/'/g, "\\'")}')">Select Distillery</button>
      </div>
    `;

    marker.bindPopup(popupContent);

    // Marker click event
    marker.on('click', () => {
      selectWhisky(w.Distillery);
    });

    markersGroup.addLayer(marker);
  });

  // Re-apply highlight to selected marker if it's in the filtered list
  // Use a short timeout to allow Leaflet to render the new markers' DOM elements
  if (selectedWhisky && markers[selectedWhisky.Distillery]) {
    setTimeout(() => {
      markers[selectedWhisky.Distillery]?.getElement()?.classList.add('active');
    }, 50);
  }
}

// --- Datatable Render, Filter, Sort, Pagination ---
function updateDashboard() {
  // 1. Filter whiskies
  let filtered = [...whiskies];
  
  if (filters.region !== 'all') {
    filtered = filtered.filter(w => w.Region.toLowerCase() === filters.region.toLowerCase());
  }

  if (filters.search) {
    const q = filters.search.toLowerCase();
    filtered = filtered.filter(w => w.Distillery.toLowerCase().includes(q));
  }

  // 2. Sort whiskies
  filtered.sort((a, b) => {
    let valA = a[sort.key];
    let valB = b[sort.key];

    // If numeric
    if (!isNaN(valA) && !isNaN(valB)) {
      valA = parseFloat(valA);
      valB = parseFloat(valB);
    } else {
      valA = String(valA).toLowerCase();
      valB = String(valB).toLowerCase();
    }

    if (valA < valB) return sort.order === 'asc' ? -1 : 1;
    if (valA > valB) return sort.order === 'asc' ? 1 : -1;
    return 0;
  });

  // 3. Paginate
  const total = filtered.length;
  const start = (pagination.page - 1) * pagination.limit;
  const end = Math.min(start + pagination.limit, total);
  const paginated = filtered.slice(start, end);

  // 4. Render Table UI
  renderTableRows(paginated);
  renderTableFooter(total, start, end);
  updateSortHeaders();

  // 5. Update Map markers
  updateMapMarkers(filtered);

  // 6. Update Scatter plot
  renderScatterPlot();
}

function renderTableRows(items) {
  const tbody = document.querySelector('.whisky-table tbody');
  tbody.innerHTML = '';

  if (items.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; color: var(--text-muted); padding: 30px;">No whiskies match your search/filters.</td></tr>`;
    return;
  }

  items.forEach(w => {
    const row = document.createElement('tr');
    row.setAttribute('data-name', w.Distillery);
    if (selectedWhisky && selectedWhisky.Distillery === w.Distillery) {
      row.className = 'selected';
    }

    row.innerHTML = `
      <td style="font-weight: 600;">${w.Distillery}</td>
      <td>${w.Region}</td>
      <td><span class="badge" style="background: rgba(226, 160, 20, 0.1); color: var(--accent-gold); padding: 2px 6px; border-radius: 4px;">${w.Body}</span></td>
      <td><span class="badge" style="background: rgba(255, 255, 255, 0.05); padding: 2px 6px; border-radius: 4px;">${w.Sweetness}</span></td>
      <td><span class="badge" style="background: rgba(255, 255, 255, 0.05); padding: 2px 6px; border-radius: 4px;">${w.Smoky}</span></td>
    `;

    row.addEventListener('click', () => {
      selectWhisky(w.Distillery);
    });

    tbody.appendChild(row);
  });
}

function renderTableFooter(total, start, end) {
  // Update stats text
  const statsText = document.getElementById('table-stats-text');
  if (total === 0) {
    statsText.textContent = 'Showing 0 to 0 of 0 entries';
  } else {
    statsText.textContent = `Showing ${start + 1} to ${end} of ${total} entries`;
  }

  // Render pagination buttons
  const container = document.getElementById('table-pagination-buttons');
  container.innerHTML = '';

  const totalPages = Math.ceil(total / pagination.limit);
  
  // Previous button
  const prevBtn = document.createElement('button');
  prevBtn.className = 'pagination-btn';
  prevBtn.innerHTML = '<i class="fa-solid fa-chevron-left"></i>';
  prevBtn.disabled = pagination.page === 1;
  prevBtn.addEventListener('click', () => {
    if (pagination.page > 1) {
      pagination.page--;
      updateDashboard();
    }
  });
  container.appendChild(prevBtn);

  // Page numbers
  const maxVisiblePages = 5;
  let startPage = Math.max(1, pagination.page - Math.floor(maxVisiblePages / 2));
  let endPage = Math.min(totalPages, startPage + maxVisiblePages - 1);
  if (endPage - startPage + 1 < maxVisiblePages) {
    startPage = Math.max(1, endPage - maxVisiblePages + 1);
  }

  for (let i = startPage; i <= endPage; i++) {
    const btn = document.createElement('button');
    btn.className = `pagination-btn ${pagination.page === i ? 'active' : ''}`;
    btn.textContent = i;
    btn.addEventListener('click', () => {
      pagination.page = i;
      updateDashboard();
    });
    container.appendChild(btn);
  }

  // Next button
  const nextBtn = document.createElement('button');
  nextBtn.className = 'pagination-btn';
  nextBtn.innerHTML = '<i class="fa-solid fa-chevron-right"></i>';
  nextBtn.disabled = pagination.page === totalPages || totalPages === 0;
  nextBtn.addEventListener('click', () => {
    if (pagination.page < totalPages) {
      pagination.page++;
      updateDashboard();
    }
  });
  container.appendChild(nextBtn);
}

// Update Table headers sort indicator icons
function updateSortHeaders() {
  document.querySelectorAll('.whisky-table th[data-sort]').forEach(th => {
    const key = th.getAttribute('data-sort');
    // Find or create the sort icon (don't duplicate)
    let icon = th.querySelector('i.sort-icon');
    if (!icon) {
      // Remove any existing <i> that may have been in the static HTML
      th.querySelectorAll('i').forEach(el => el.remove());
      icon = document.createElement('i');
      icon.classList.add('sort-icon');
      th.appendChild(icon);
    }

    if (sort.key === key) {
      icon.className = 'sort-icon fa-solid ' + (sort.order === 'asc' ? 'fa-arrow-up-short-wide' : 'fa-arrow-down-wide-short');
      icon.style.color = 'var(--accent-gold)';
    } else {
      icon.className = 'sort-icon fa-solid fa-sort';
      icon.style.color = 'var(--text-muted)';
    }
  });
}
