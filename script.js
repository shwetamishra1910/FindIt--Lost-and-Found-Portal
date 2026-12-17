(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const categories = ['Electronics', 'Documents', 'Accessories', 'Clothing', 'Other'];
  let reports = [];
  let matches = [];
  let currentUser = null;
  let dashboardTab = 'lost';
  let toastTimer;
  let submitting = false;

  const socket = window.io ? window.io() : null;

  function showToast(message, type = 'success') {
    const toast = $('toast');
    toast.textContent = message;
    toast.className = 'toast visible toast-' + type;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('visible'), 3600);
  }

  async function api(url, options = {}) {
    const response = await fetch(url, {
      credentials: 'same-origin',
      headers: options.body instanceof FormData ? undefined : { 'Content-Type': 'application/json' },
      ...options
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Request failed.');
    return data;
  }

  function formatDate(value) {
    const date = new Date(String(value) + 'T00:00:00');
    return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, {
      month: 'short', day: 'numeric', year: 'numeric'
    });
  }

  function localToday() {
    const now = new Date();
    return now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' +
      String(now.getDate()).padStart(2, '0');
  }

  function sortedReports(list) {
    const sort = $('sortFilter') ? $('sortFilter').value : 'newest';
    return list.slice().sort((a, b) => {
      const av = String(a.created_at || a.date || '');
      const bv = String(b.created_at || b.date || '');
      return sort === 'oldest' ? av.localeCompare(bv) : bv.localeCompare(av);
    });
  }

  function cardImage(report) {
    return report.image_path
      ? '<img class="item-card-image" src="' + escapeHtml(report.image_path) + '" alt="' + escapeHtml(report.name) + '">'
      : '<div class="item-card-placeholder" aria-hidden="true">' + (report.type === 'lost' ? '⌕' : '＋') + '</div>';
  }

  function itemCard(report) {
    return '<article class="item-card" role="button" tabindex="0" data-details="' + escapeHtml(report.public_id) + '">' +
      cardImage(report) +
      '<div class="item-card-top"><span class="type-badge type-' + escapeHtml(report.type) + '">' +
      (report.type === 'lost' ? 'Lost item' : 'Found item') + '</span>' +
      (report.resolved
        ? '<span class="resolved-badge">✓ Resolved</span>'
        : '<span class="category-tag">' + escapeHtml(report.category) + '</span>') + '</div>' +
      '<h3 title="' + escapeHtml(report.name) + '">' + escapeHtml(report.name) + '</h3>' +
      '<p class="item-description">' + escapeHtml(report.description || 'No description provided.') + '</p>' +
      '<div class="item-meta"><span title="' + escapeHtml(report.location || '') + '">⌖ ' +
      (report.type === 'lost' ? 'Last seen' : 'Found at') + ': ' + escapeHtml(report.location || 'Not specified') +
      '</span><span>' + escapeHtml(formatDate(report.date)) + '</span></div>' +
      '<div class="item-card-actions">' +
      (currentUser && report.user_id === currentUser.id
        ? '<button class="card-action" type="button" data-action="resolve" data-id="' + escapeHtml(report.public_id) + '"' +
          (report.resolved ? ' disabled' : '') + '>' + (report.resolved ? 'Resolved' : 'Mark resolved') + '</button>' +
          '<button class="card-action delete" type="button" data-action="delete" data-id="' + escapeHtml(report.public_id) + '">Delete</button>'
        : '<button class="card-action" type="button" data-action="details" data-id="' + escapeHtml(report.public_id) + '">View details</button>') +
      '</div></article>';
  }

  function emptyState(title, message, icon = '⌕') {
    return '<div class="empty-state"><span class="empty-icon" aria-hidden="true">' + icon +
      '</span><h3>' + escapeHtml(title) + '</h3><p>' + escapeHtml(message) + '</p></div>';
  }

  async function loadPublicData() {
    try {
      const [reportData, matchData, stats] = await Promise.all([
        api('/api/reports'), api('/api/matches'), api('/api/stats')
      ]);
      reports = reportData.reports || [];
      matches = matchData.matches || [];
      $('lostStat').textContent = stats.lost;
      $('foundStat').textContent = stats.found;
      $('resolvedStat').textContent = stats.resolved;
      renderAll();
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  function renderAll() {
    renderRecent();
    renderBrowse();
    renderMatches();
  }

  function renderRecent() {
    const recent = sortedReports(reports).slice(0, 3);
    $('recentItems').innerHTML = recent.length
      ? recent.map(itemCard).join('')
      : emptyState('No reports yet', 'Be the first to report a lost or found item.', '＋');
  }

  function renderBrowse() {
    const query = ($('searchInput').value || '').trim().toLocaleLowerCase();
    const type = $('typeFilter').value;
    const category = $('categoryFilter').value;
    const status = $('statusFilter').value;
    const filtered = sortedReports(reports).filter(report => {
      const searchable = [report.name, report.description, report.location, report.category]
        .join(' ').toLocaleLowerCase();
      return (!query || searchable.includes(query)) &&
        (type === 'all' || report.type === type) &&
        (category === 'all' || report.category === category) &&
        (status === 'all' || (status === 'resolved' ? report.resolved : !report.resolved));
    });
    $('browseItems').innerHTML = filtered.length
      ? filtered.map(itemCard).join('')
      : emptyState(reports.length ? 'No items found' : 'Nothing on the board yet',
        reports.length ? 'Try another search or change your filters.' : 'Reports from your community will show up here.');
  }

  function renderMatches() {
    $('matchCount').textContent = matches.length;
    $('matchItems').innerHTML = matches.length ? matches.map(match =>
      '<article class="match-card"><div class="match-item"><span class="type-badge type-lost">Lost</span><strong>' +
      escapeHtml(match.lost.name) + '</strong><small>' + escapeHtml(match.lost.category) + ' · ' +
      escapeHtml(match.lost.location) + '</small></div><span class="match-connector" aria-label="Possible match">↔</span>' +
      '<div class="match-item"><span class="type-badge type-found">Found</span><strong>' +
      escapeHtml(match.found.name) + '</strong><small>' + escapeHtml(match.found.category) + ' · ' +
      escapeHtml(match.found.location) + '</small></div></article>'
    ).join('') : emptyState('No possible matches yet',
      'When lost and found reports have similar names, categories and locations, suggestions will appear here.', '✦');
  }

  async function checkSession() {
    try {
      const data = await api('/api/auth/me');
      setCurrentUser(data.user);
    } catch (error) {
      setCurrentUser(null);
    }
  }

  function setCurrentUser(user) {
    currentUser = user;
    document.querySelectorAll('.guest-action').forEach(el => el.hidden = Boolean(user));
    document.querySelectorAll('.user-action').forEach(el => el.hidden = !user);
    if (user) {
      $('profileButton').textContent = user.name;
      loadNotifications();
      loadDashboard();
    } else {
      $('notificationCount').textContent = '0';
    }
    renderAll();
  }

  function openAuth(mode) {
    $('authMode').value = mode;
    $('authTitle').textContent = mode === 'register' ? 'Create account' : 'Log in';
    $('authSubmit').textContent = mode === 'register' ? 'Create account' : 'Log in';
    $('authNameField').hidden = mode !== 'register';
    $('authForm').reset();
    $('authDialog').showModal();
  }

  function openForm(type) {
    if (!currentUser) {
      openAuth('login');
      showToast('Please log in before submitting a report.', 'info');
      return;
    }
    const isLost = type === 'lost';
    $('reportForm').reset();
    $('itemType').value = type;
    $('dialogEyebrow').textContent = isLost ? 'LOST ITEM REPORT' : 'FOUND ITEM REPORT';
    $('dialogTitle').textContent = isLost ? 'Report a lost item' : 'Report a found item';
    $('dialogDescription').textContent = isLost ? 'Tell us what went missing and where you last saw it.' : 'Share details so we can help find its owner.';
    $('locationLabel').childNodes[0].textContent = isLost ? 'Last seen location ' : 'Found location ';
    $('dateLabel').childNodes[0].textContent = isLost ? 'Date lost ' : 'Date found ';
    $('reportForm').elements.location.placeholder = isLost ? 'Where did you last see it?' : 'Where did you find it?';
    $('reportForm').elements.date.max = localToday();
    $('emailConsentField').hidden = !isLost;
    $('imagePreviewWrap').hidden = true;
    $('submitButton').textContent = isLost ? 'Submit lost report' : 'Submit found report';
    $('reportDialog').showModal();
  }

  async function openDetails(publicId) {
    const report = reports.find(item => item.public_id === publicId);
    if (!report) return;
    let email = '';
    if (currentUser) {
      try {
        const detail = await api('/api/reports/' + encodeURIComponent(publicId) + '/detail');
        email = detail.report.email || '';
        if (detail.report.contactName) report.contactName = detail.report.contactName;
      } catch (error) {
        showToast('Could not load contact details.', 'error');
      }
    }
    const subject = 'About ' + report.name + ' (Report ' + report.public_id + ')';
    const mailto = 'mailto:' + encodeURIComponent(email) +
      '?subject=' + encodeURIComponent(subject);
    $('detailsEyebrow').textContent = report.type === 'lost' ? 'LOST ITEM DETAILS' : 'FOUND ITEM DETAILS';
    $('detailsTitle').textContent = report.name;
    const image = report.image_path
      ? '<img class="details-image" src="' + escapeHtml(report.image_path) + '" alt="' + escapeHtml(report.name) + '">'
      : '<div class="details-image details-image-empty">No image</div>';
    let actions = currentUser
      ? '<a class="button button-primary" href="' + escapeHtml(mailto) + '">Contact owner</a>'
      : '<button class="button button-primary" type="button" id="detailsLogin">Log in to contact owner</button>';
    if (currentUser && report.type === 'found' && report.user_id !== currentUser.id && !report.resolved) {
      actions += '<button class="button button-outline" type="button" id="claimItemButton" data-claim="' +
        escapeHtml(report.public_id) + '">Request ownership</button>';
    }
    actions += '<button class="button button-outline" type="button" id="closeDetailsAction">Close</button>';
    $('detailsContent').innerHTML = image +
      '<div class="details-grid">' +
      '<div><span>Status</span><strong>' + (report.resolved ? 'Resolved' : 'Open') + '</strong></div>' +
      '<div><span>Category</span><strong>' + escapeHtml(report.category) + '</strong></div>' +
      '<div><span>Location</span><strong>' + escapeHtml(report.location) + '</strong></div>' +
      '<div><span>Date</span><strong>' + escapeHtml(formatDate(report.date)) + '</strong></div>' +
      '<div><span>Reported by</span><strong>' + escapeHtml(report.contactName || 'Community member') + '</strong></div>' +
      '<div><span>Report ID</span><strong class="details-id">' + escapeHtml(report.public_id) + '</strong></div>' +
      '</div><div class="details-description"><span>Description</span><p>' +
      escapeHtml(report.description) + '</p></div><div class="details-actions">' + actions + '</div>';
    $('detailsDialog').showModal();
  }

  async function loadNotifications() {
    if (!currentUser) return;
    try {
      const data = await api('/api/notifications');
      $('notificationCount').textContent = data.unread > 99 ? '99+' : data.unread;
      $('notificationCount').hidden = data.unread === 0;
      $('notificationList').innerHTML = data.notifications.length
        ? data.notifications.map(item =>
          '<button type="button" class="notification-item' + (item.read ? '' : ' unread') +
          '" data-notification="' + item.id + '"><strong>' + escapeHtml(item.message) +
          '</strong><small>' + escapeHtml(formatDate(item.created_at.slice(0, 10))) + '</small></button>'
        ).join('')
        : '<div class="notification-empty">No notifications yet.</div>';
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  async function loadDashboard() {
    if (!currentUser) return;
    try {
      const data = await api('/api/dashboard');
      if (dashboardTab === 'lost') {
        $('dashboardContent').innerHTML = data.lost.length
          ? data.lost.map(itemCard).join('')
          : emptyState('No lost reports', 'You have not submitted a lost item report.');
      } else if (dashboardTab === 'found') {
        $('dashboardContent').innerHTML = data.found.length
          ? data.found.map(itemCard).join('')
          : emptyState('No found reports', 'You have not submitted a found item report.');
      } else {
        const mine = data.mineClaims.map(claim =>
          '<article class="claim-card"><strong>' + escapeHtml(claim.item_name) +
          '</strong><span class="status-badge status-' + escapeHtml(claim.status) + '">' +
          escapeHtml(claim.status) + '</span></article>');
        const received = data.receivedClaims.map(claim =>
          '<article class="claim-card"><div><strong>' + escapeHtml(claim.item_name) +
          '</strong><p>From ' + escapeHtml(claim.claimant_name) + '</p></div>' +
          (claim.status === 'pending'
            ? '<div class="claim-actions"><button class="card-action" data-claim-status="' + claim.id +
              '" data-status="approved">Approve</button><button class="card-action delete" data-claim-status="' +
              claim.id + '" data-status="rejected">Reject</button></div>'
            : '<span class="status-badge status-' + escapeHtml(claim.status) + '">' + escapeHtml(claim.status) + '</span>') +
          '</article>');
        const emailStatus = (data.emailNotifications || []).map(item =>
          '<article class="claim-card"><strong>Email match notification</strong><span class="status-badge status-' +
          escapeHtml(item.status) + '">' + escapeHtml(item.status) +
          (item.status === 'skipped' ? ' (SMTP not configured)' : '') + '</span></article>');
        $('dashboardContent').innerHTML = mine.concat(received, emailStatus).join('') ||
          emptyState('No claim requests', 'Ownership requests you make or receive will appear here.');
      }
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  // Authentication
  document.querySelectorAll('[data-auth]').forEach(button =>
    button.addEventListener('click', () => openAuth(button.dataset.auth)));
  $('closeAuth').addEventListener('click', () => $('authDialog').close());
  $('cancelAuth').addEventListener('click', () => $('authDialog').close());
  $('authDialog').addEventListener('click', event => { if (event.target === $('authDialog')) $('authDialog').close(); });
  $('authForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (submitting) return;
    submitting = true;
    const mode = $('authMode').value;
    const form = new FormData($('authForm'));
    const body = { email: String(form.get('email')).trim(), password: String(form.get('password')) };
    if (mode === 'register') body.name = String(form.get('name')).trim();
    try {
      const data = await api('/api/auth/' + mode, { method: 'POST', body: JSON.stringify(body) });
      setCurrentUser(data.user);
      await importLocalReports();
      await loadPublicData();
      $('authDialog').close();
      showToast(mode === 'register' ? 'Account created.' : 'Welcome back.');
    } catch (error) {
      showToast(error.message, 'error');
    } finally {
      submitting = false;
    }
  });
  $('logoutButton').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST', body: '{}' });
    setCurrentUser(null);
    showToast('Logged out.');
  });

  // Reports
  document.querySelectorAll('[data-open-form]').forEach(button =>
    button.addEventListener('click', () => openForm(button.dataset.openForm)));
  $('closeDialog').addEventListener('click', () => $('reportDialog').close());
  $('cancelDialog').addEventListener('click', () => $('reportDialog').close());
  $('reportDialog').addEventListener('click', event => { if (event.target === $('reportDialog')) $('reportDialog').close(); });
  $('imageInput').addEventListener('change', () => {
    const file = $('imageInput').files[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
      $('imageInput').value = '';
      showToast('Choose a PNG, JPG, GIF or WebP image.', 'error');
      return;
    }
    if (file.size > 1024 * 1024) {
      $('imageInput').value = '';
      showToast('The image must be 1 MB or smaller.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => { $('imagePreview').src = reader.result; $('imagePreviewWrap').hidden = false; };
    reader.readAsDataURL(file);
  });
  $('removeImage').addEventListener('click', () => {
    $('imageInput').value = '';
    $('imagePreview').removeAttribute('src');
    $('imagePreviewWrap').hidden = true;
  });
  $('reportForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (submitting || !$('reportForm').reportValidity()) return;
    const formData = new FormData($('reportForm'));
    const fields = ['name', 'location', 'description'];
    if (fields.some(field => !String(formData.get(field)).trim())) {
      showToast('Please complete all text fields.', 'error');
      return;
    }
    submitting = true;
    $('submitButton').disabled = true;
    try {
      const data = await api('/api/reports', { method: 'POST', body: formData });
      $('reportDialog').close();
      $('reportForm').reset();
      $('imagePreviewWrap').hidden = true;
      await loadPublicData();
      showToast(data.report.type === 'lost' ? 'Lost item report submitted.' : 'Found item report submitted.');
    } catch (error) {
      showToast(error.message, 'error');
    } finally {
      submitting = false;
      $('submitButton').disabled = false;
    }
  });

  document.addEventListener('click', async event => {
    const detailCard = event.target.closest('[data-details]');
    if (detailCard && !event.target.closest('[data-action]')) openDetails(detailCard.dataset.details);

    const action = event.target.closest('[data-action]');
    if (action) {
      event.stopPropagation();
      if (action.dataset.action === 'resolve') {
        try {
          await api('/api/reports/' + action.dataset.id + '/resolve', { method: 'PATCH', body: '{}' });
          await loadPublicData();
          await loadDashboard();
          showToast('Item marked as resolved.');
        } catch (error) { showToast(error.message, 'error'); }
      }
      if (action.dataset.action === 'delete') {
        if (!confirm('Delete this report? This action cannot be undone.')) return;
        try {
          await api('/api/reports/' + action.dataset.id, { method: 'DELETE' });
          await loadPublicData();
          await loadDashboard();
          showToast('Report deleted.');
        } catch (error) { showToast(error.message, 'error'); }
      }
      if (action.dataset.action === 'details') openDetails(action.dataset.id);
    }

    if (event.target.id === 'closeDetailsAction') $('detailsDialog').close();
    if (event.target.id === 'detailsLogin') {
      $('detailsDialog').close();
      openAuth('login');
    }
    if (event.target.id === 'claimItemButton') {
      const proof = prompt('Briefly explain why this item belongs to you:');
      if (!proof) return;
      try {
        await api('/api/claims', { method: 'POST', body: JSON.stringify({
          reportId: event.target.dataset.claim, proof
        }) });
        $('detailsDialog').close();
        await loadDashboard();
        showToast('Ownership request submitted.');
      } catch (error) { showToast(error.message, 'error'); }
    }
    const claimStatus = event.target.closest('[data-claim-status]');
    if (claimStatus) {
      try {
        await api('/api/claims/' + claimStatus.dataset.claimStatus + '/status', {
          method: 'PATCH',
          body: JSON.stringify({ status: claimStatus.dataset.status })
        });
        await loadPublicData();
        await loadDashboard();
        await loadNotifications();
        showToast('Claim ' + claimStatus.dataset.status + '.');
      } catch (error) { showToast(error.message, 'error'); }
    }
  });

  document.addEventListener('keydown', event => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-details]')) {
      event.preventDefault();
      openDetails(event.target.dataset.details);
    }
  });

  // Filters and dashboard
  ['searchInput', 'typeFilter', 'categoryFilter', 'statusFilter', 'sortFilter'].forEach(id => {
    $(id).addEventListener(id === 'searchInput' ? 'input' : 'change', renderBrowse);
  });
  document.querySelectorAll('[data-dashboard-tab]').forEach(button =>
    button.addEventListener('click', () => {
      dashboardTab = button.dataset.dashboardTab;
      document.querySelectorAll('[data-dashboard-tab]').forEach(tab => tab.classList.toggle('active', tab === button));
      loadDashboard();
    }));
  $('profileButton').addEventListener('click', () => {
    $('dashboard').hidden = false;
    $('dashboard').scrollIntoView({ behavior: 'smooth' });
  });

  // Notifications
  $('notificationBell').addEventListener('click', () =>
    $('notificationPanel').hidden = !$('notificationPanel').hidden);
  $('markRead').addEventListener('click', async () => {
    await api('/api/notifications/read', { method: 'POST', body: '{}' });
    await loadNotifications();
  });
  $('notificationList').addEventListener('click', async event => {
    const item = event.target.closest('[data-notification]');
    if (!item) return;
    await api('/api/notifications/' + item.dataset.notification + '/read', { method: 'POST', body: '{}' });
    await loadNotifications();
  });
  $('closeDetails').addEventListener('click', () => $('detailsDialog').close());
  $('detailsDialog').addEventListener('click', event => { if (event.target === $('detailsDialog')) $('detailsDialog').close(); });

  // Navigation
  document.querySelectorAll('.nav-link').forEach(link => link.addEventListener('click', () => {
    document.querySelectorAll('.nav-link').forEach(nav => nav.classList.remove('active'));
    link.classList.add('active');
  }));
  $('menuToggle').addEventListener('click', () => {
    const open = $('mainNav').classList.toggle('open');
    $('menuToggle').setAttribute('aria-expanded', String(open));
  });
  $('currentYear').textContent = new Date().getFullYear();

  if (socket) {
    socket.on('reports_changed', loadPublicData);
    socket.on('stats_changed', loadPublicData);
    socket.on('notification', data => {
      showToast(data.message, 'info');
      loadNotifications();
      loadDashboard();
    });
    socket.on('dashboard_changed', () => { loadDashboard(); loadNotifications(); });
  }

  async function importLocalReports() {
    const saved = localStorage.getItem('findit-items-v1');
    if (!saved) return;
    try {
      const items = JSON.parse(saved);
      if (Array.isArray(items) && items.length) {
        await api('/api/migration/import-local', { method: 'POST', body: JSON.stringify({ items }) });
      }
      localStorage.removeItem('findit-items-v1');
    } catch (error) {
      // Keep browser records intact if migration cannot complete.
    }
  }

  checkSession().then(() => importLocalReports().then(loadPublicData));
}());
