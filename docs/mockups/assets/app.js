/* Builds the shared screen frame around each mockup page, and the "Mockup controls"
   panel. Everything here is a prototype aid. Nothing on these screens is real data. */
(function () {
  'use strict'

  var I = {
    home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>',
    inbox: '<path d="M3 13l3-8h12l3 8"/><path d="M3 13v6h18v-6h-5l-1 3H9l-1-3z"/>',
    cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    camp: '<path d="M4 14l12-8v12L4 14z"/><path d="M16 9h3a2 2 0 010 6h-3M7 15l1 5h3l-1-4"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
    leads: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 3-6 6.5-6s6.5 2.4 6.5 6"/><path d="M16 5.5a3.2 3.2 0 010 6M18 14c2.2.6 3.5 2.4 3.5 5"/>',
    agents: '<rect x="5" y="7" width="14" height="11" rx="3"/><path d="M12 7V4M9 12h.01M15 12h.01M9 15.5h6"/>',
    chart: '<path d="M4 20V4M4 20h16"/><path d="M8 16l4-5 3 3 5-7"/>',
    bell: '<path d="M6 17V11a6 6 0 0112 0v6l2 2H4z"/><path d="M10 21h4"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 00-.1-1.2l2-1.5-2-3.4-2.3.9a7 7 0 00-2-1.2L14.2 3h-4.4l-.4 2.6a7 7 0 00-2 1.2l-2.3-.9-2 3.4 2 1.5A7 7 0 005 12c0 .4 0 .8.1 1.2l-2 1.5 2 3.4 2.3-.9c.6.5 1.3.9 2 1.2l.4 2.6h4.4l.4-2.6c.7-.3 1.4-.7 2-1.2l2.3.9 2-3.4-2-1.5c.1-.4.1-.8.1-1.2z"/>',
    film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M3 15h18M8 4v16M16 4v16"/>'
  }
  function icon(name) {
    return '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + I[name] + '</svg>'
  }
  window.mockIcon = icon

  // role -> which rail items it can reach
  var NAV = [
    { id: 'home', label: 'Home', href: 'home.html', icon: 'home', roles: 'owner admin approver viewer' },
    { id: 'inbox', label: 'Approval inbox', href: 'inbox.html', icon: 'inbox', count: '7', late: '2', roles: 'owner admin approver' },
    { id: 'calendar', label: 'Content calendar', href: 'calendar.html', icon: 'cal', roles: 'owner admin approver viewer' },
    { id: 'campaigns', label: 'Campaigns', href: 'campaigns.html', icon: 'camp', roles: 'owner admin approver viewer' },
    { id: 'visibility', label: 'Search and AI visibility', href: 'visibility.html', icon: 'search', roles: 'owner admin approver viewer' },
    { id: 'leads', label: 'Leads and pipeline', href: 'leads.html', icon: 'leads', roles: 'owner admin sales' },
    { id: 'agents', label: 'Agents', href: 'agents.html', icon: 'agents', roles: 'owner admin' },
    { id: 'reports', label: 'Reports', href: 'reports.html', icon: 'chart', roles: 'owner admin approver viewer' },
    { id: 'alerts', label: 'Alerts and incidents', href: 'alerts.html', icon: 'bell', count: '3', roles: 'owner admin' },
    { id: 'settings', label: 'Settings', href: 'settings.html', icon: 'gear', roles: 'owner admin' },
    // The self-serve customer (a business that buys services): its own short menu, in groups.
    { id: 'chome', grp: 'Overview', label: 'Home', href: 'customer-home.html', icon: 'home', roles: 'customer' },
    { id: 'shop', label: 'Order a service', href: 'shop.html', icon: 'camp', roles: 'customer' },
    { id: 'capprovals', grp: 'Your work', label: 'Approvals', href: 'c-approvals.html', icon: 'inbox', count: '5', roles: 'customer' },
    { id: 'ccalendar', label: 'Calendar', href: 'c-calendar.html', icon: 'cal', roles: 'customer' },
    { id: 'ccampaigns', label: 'Campaigns', href: 'c-campaigns.html', icon: 'camp', roles: 'customer' },
    { id: 'ccontent', label: 'Content', href: 'c-content.html', icon: 'film', roles: 'customer' },
    { id: 'cideas', label: 'Ideas and scripts', href: 'c-ideas.html', icon: 'search', roles: 'customer' },
    { id: 'cconnect', label: 'Connected accounts', href: 'c-connect.html', icon: 'leads', roles: 'customer' },
    { id: 'activity', grp: 'Watch and control', label: 'Agents', href: 'activity.html', icon: 'agents', roles: 'customer' },
    { id: 'spending', label: 'Spending', href: 'spending.html', icon: 'chart', roles: 'customer' },
    { id: 'creport', grp: 'Results', label: 'Reports', href: 'c-reports.html', icon: 'search', roles: 'customer' },
    { id: 'caccount', label: 'Account', href: 'c-account.html', icon: 'gear', roles: 'customer' },
    // The platform owner's back office: every customer, money, coupons, prices, platform health.
    { id: 'aoverview', grp: 'Business', label: 'Overview', href: 'admin-home.html', icon: 'home', roles: 'superadmin' },
    { id: 'acustomers', label: 'Customers', href: 'admin-customers.html', icon: 'leads', count: '2', roles: 'superadmin' },
    { id: 'apayments', label: 'Payments and refunds', href: 'admin-payments.html', icon: 'chart', roles: 'superadmin' },
    { id: 'acoupons', grp: 'Selling', label: 'Coupons', href: 'admin-coupons.html', icon: 'camp', roles: 'superadmin' },
    { id: 'aprices', label: 'Prices and plans', href: 'admin-prices.html', icon: 'film', roles: 'superadmin' },
    { id: 'ahealth', grp: 'Platform', label: 'Agents and health', href: 'admin-health.html', icon: 'agents', count: '1', roles: 'superadmin' },
    { id: 'asettings', label: 'Payments setup', href: 'admin-settings.html', icon: 'gear', roles: 'superadmin' }
  ]
  var SUB = {
    settings: [
      ['settings', 'Brand', 'settings.html'], ['users', 'Users and roles', 'users.html'],
      ['approvals-settings', 'Approvals', 'approvals-settings.html'], ['safety', 'Kill switch and shadow mode', 'safety.html'],
      ['connections', 'Connected accounts', 'connections.html'], ['profile', 'Brand profile and facts', 'profile.html'],
      ['rules', 'Safety rules', 'rules.html'], ['answers', 'Approved answers', 'answers.html'],
      ['domains', 'Link domains', 'domains.html'], ['budgets', 'Budgets and costs', 'budgets.html'],
      ['data', 'Data', 'data.html'], ['audit', 'Audit log', 'audit.html']
    ],
    agents: [['agents', 'Agents', 'agents.html'], ['dead-letters', 'Dead letters', 'dead-letters.html'], ['actions', 'Unresolved actions', 'actions.html']],
    leads: [['leads', 'Pipeline', 'leads.html'], ['replies', 'Reply log', 'replies.html']]
  }
  var ROLES = { owner: 'Platform owner', admin: 'Brand admin', approver: 'Brand approver', sales: 'Sales contact', viewer: 'Viewer', customer: 'Customer (self-serve)', superadmin: 'Super admin (platform owner)' }
  var WHO = { owner: ['Sachin Tripathi', 'ST'], admin: ['Brand admin (sample)', 'BA'], approver: ['Brand approver (sample)', 'AP'], sales: ['Sales contact (sample)', 'SC'], viewer: ['Viewer (sample)', 'VW'], customer: ['Meera (sample)', 'ME'], superadmin: ['Sachin Tripathi', 'ST'] }

  var state = { role: 'owner', late: true, shadow: false, kill: false, phone: false }
  try {
    var saved = JSON.parse(localStorage.getItem('mockState') || '{}')
    Object.keys(saved).forEach(function (k) { state[k] = saved[k] })
  } catch (e) { /* storage unavailable: defaults apply */ }
  function save() { try { localStorage.setItem('mockState', JSON.stringify(state)) } catch (e) { /* ignore */ } }


  // ---------- guided tour: the whole customer journey, in order ----------
  var TOUR = [
    ['site.html', 'The website', 'Discover', 'A visitor lands, can run a free check, or build an order and see the price.'],
    ['free-check.html', 'The free website check', 'Discover', 'In about two minutes a visitor gets a score and a fix-first list, before they have an account.'],
    ['billing.html', 'Create an account', 'Sign up', 'Business name, website, email and password.'],
    ['enrol.html', 'Set up the second sign-in step', 'Sign up', 'An authenticator app protects the account. Backup codes are shown once.'],
    ['shop.html', 'Choose services', 'Order and pay', 'SEO, AEO, GEO, campaigns and content. The price updates as you choose.'],
    ['campaign-setup.html', 'Pick campaign platforms', 'Order and pay', 'Meta, Google, LinkedIn, X. Posts, ads or both. A goal and a monthly ad cap per platform.'],
    ['content-source.html', 'How content is made', 'Order and pay', 'Upload your own, have AI tools make it with price estimates, or both.'],
    ['checkout.html', 'Pay', 'Order and pay', 'The whole order with tax, the rule for stopping, then payment by UPI or card.'],
    ['welcome.html', 'Payment confirmed', 'Order and pay', 'A receipt, and what happens next.'],
    ['customer-questionnaire.html', 'The questionnaire', 'Set up', 'Only questions for what was bought, filled in from the website where possible.'],
    ['c-connect.html', 'Connect your accounts', 'Set up', 'Instagram, Facebook, LinkedIn and ad accounts, with plain words on what we can and cannot do.'],
    ['c-content.html', 'Your content', 'Set up', 'Upload photos and videos. Approve AI estimates before anything is made.'],
    ['starting.html', 'Your agents are starting', 'Set up', 'Each agent begins; the first posts come to you for approval.'],
    ['sign-in.html', 'Sign in (every later visit)', 'Run', 'Email and password.'],
    ['sign-in-verify.html', 'Enter your code', 'Run', 'The six-digit code from the authenticator app.'],
    ['customer-home.html', 'Home', 'Run', 'What needs you first, then each service, its state and its spend.'],
    ['activity.html', 'Agents', 'Run', 'Each agent, what it is doing now and what it costs. Pause one, undo a step, and see what they do without asking.'],
    ['c-approvals.html', 'Approvals', 'Run', 'Posts that passed every check can be approved together. Anything that spends money needs its own yes.'],
    ['c-post.html', 'Review one post', 'Run', 'The post as it will look, the checks it passed, and approve, ask for changes or reject.'],
    ['c-calendar.html', 'Calendar', 'Run', 'What is planned, waiting, approved and published, week by week.'],
    ['c-campaigns.html', 'Campaigns', 'Run', 'Each platform: posts and ads, budget caps, results, and suggestions to approve.'],
    ['c-ideas.html', 'Ideas and scripts', 'Run', 'Ask the AI for research and a script first. A video or picture is made only after you like the script and approve its price.'],
    ['spending.html', 'Spending', 'Run', 'Used so far, where you will be by month end, and what happens when a limit is reached.'],
    ['c-reports.html', 'Reports', 'Report and renew', 'Weekly reports, website reports and the monthly report, each as a PDF.'],
    ['search-report.html', 'Website report', 'Report and renew', 'SEO, AEO and GEO findings, AI visibility and what changed since last time.'],
    ['monthly-report.html', 'The monthly report', 'Report and renew', 'The month in plain words: results, spend, what happened to approvals, and what to do next.'],
    ['c-account.html', 'Account, renewal and stopping', 'Report and renew', 'Renewal date, invoices, people, and how to stop or take your data.']
  ]
  window.MOCK_TOUR = TOUR
  var here = (location.pathname.split('/').pop() || 'index.html')
  var qs = new URLSearchParams(location.search)
  if (qs.get('tour') === '1') {
    var st = TOUR.filter(function (t) { return t[0] === here })[0]
    if (st && st[0] !== 'site.html' && st[0] !== 'free-check.html' && state.role !== 'customer') { state.role = 'customer'; save() }
    try { history.replaceState(null, '', location.pathname + location.hash) } catch (e) { /* ignore */ }
  }
  var BIZ = [['Greenleaf Organics', 'GO', 5], ['Greenleaf Café', 'GC', 1], ['Meera Pickles', 'MP', 0]]
  var forced = document.body && document.body.dataset.role
  if (forced && state.role !== forced) { state.role = forced; save() }
  else if (!forced && state.role === 'superadmin' && document.body && (document.body.dataset.layout || 'app') === 'app') { state.role = 'owner'; save() }
  var THUMB = qs.get('thumb') === '1'
  if (THUMB) document.documentElement.classList.add('is-thumb')

  function addTour() {
    if (THUMB) return
    var i = -1
    TOUR.forEach(function (t, k) { if (t[0] === here) i = k })
    if (i < 0) return
    var hidden = false
    try { hidden = sessionStorage.getItem('tourHidden') === '1' } catch (e) { /* ignore */ }
    var t = TOUR[i], prev = TOUR[i - 1], next = TOUR[i + 1]
    if (!document.querySelector('link[href="assets/tour.css"]')) { var lk = document.createElement('link'); lk.rel = 'stylesheet'; lk.href = 'assets/tour.css'; document.head.appendChild(lk) }
    var stages = []; TOUR.forEach(function (x) { if (stages.indexOf(x[2]) < 0) stages.push(x[2]) })
    var strip = '<ol class="tour-st" aria-label="Stages">' + stages.map(function (sname) {
      var first = 0; TOUR.some(function (x, k) { if (x[2] === sname) { first = k; return true } return false })
      var cls = sname === t[2] ? ' class="on"' : (stages.indexOf(sname) < stages.indexOf(t[2]) ? ' class="past"' : '')
      return '<li' + cls + '><a href="' + TOUR[first][0] + '?tour=1">' + sname + '</a></li>' }).join('') + '</ol>'
    var bar = el('<div class="tour" role="region" aria-label="Guided tour"><div class="tour-prog" style="width:' + Math.round((i + 1) / TOUR.length * 100) + '%"></div><div class="tour-main"><div class="tour-txt"><span class="tour-n">Step ' + (i + 1) + ' of ' + TOUR.length + ' · ' + t[2] + '</span><b>' + t[1] + '</b><span class="tour-d">' + t[3] + '</span></div>' +
      '<div class="tour-btns">' + (prev ? '<a class="tb" href="' + prev[0] + '?tour=1">Back</a>' : '') + '<a class="tb" href="flow.html?tour=1">Journey map</a>' +
      (next ? '<a class="tb go" href="' + next[0] + '?tour=1">Next: ' + next[1] + '</a>' : '<a class="tb go" href="flow.html?tour=1">Back to the map</a>') + '<button type="button" class="tb x" aria-label="Hide the tour">Hide</button></div></div>' + strip + '</div>')
    var tab = el('<button type="button" class="tour-tab">Show the tour</button>')
    function show(v) { bar.style.display = v ? 'block' : 'none'; tab.style.display = v ? 'none' : 'block'; document.body.classList.toggle('has-tour', v) }
    bar.querySelector('.x').addEventListener('click', function () { try { sessionStorage.setItem('tourHidden', '1') } catch (e) { /* ignore */ } show(false) })
    tab.addEventListener('click', function () { try { sessionStorage.removeItem('tourHidden') } catch (e) { /* ignore */ } show(true) })
    document.body.appendChild(bar); document.body.appendChild(tab)
    show(!hidden)
  }

  function el(html) { var d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstChild }

  function shell() {
    var body = document.body
    var layout = body.dataset.layout || 'app'
    body.classList.add('role-' + state.role)
    var main = document.getElementById('content')
    if (layout === 'app' && main) {
      var page = body.dataset.page
      var section = body.dataset.section
      var navId = body.dataset.nav || section || page
      var allowed = NAV.filter(function (n) { return n.roles.split(' ').indexOf(state.role) > -1 })
      var rail = '<nav class="rail" aria-label="Main">' +
        '<div class="logo">' + '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.2"/><path d="M12 3v6.8M12 14.2V21M3 12h6.8M14.2 12H21M5.6 5.6l4.8 4.8M13.6 13.6l4.8 4.8M18.4 5.6l-4.8 4.8M10.4 13.6l-4.8 4.8"/></svg><span>Sarathi</span></div>' +
        (state.role === 'customer' ? bizPicker() : state.role === 'superadmin' ? '<div class="brandpick" style="cursor:default"><span class="mark">BO</span><span><small>Platform owner</small><strong>Back office</strong></span></div>' : '<button class="brandpick" type="button" onclick="location.href=\'brands.html\'" title="Switch brand"><span class="mark">AG</span><span><small>Brand</small><strong>Aztek Global</strong></span></button>') +
        '<div class="railnav">' + allowed.map(function (n) {
          var g = n.grp ? '<div class="grp">' + n.grp + '</div>' : ''
          var c = n.count ? '<span class="count' + (n.late && state.late ? ' late' : '') + '">' + (n.late && state.late ? n.late + ' late' : n.count) + '</span>' : ''
          return g + '<a href="' + n.href + '"' + (navId === n.id ? ' aria-current="page"' : '') + '>' + icon(n.icon) + '<span>' + n.label + '</span>' + c + '</a>'
        }).join('') + '</div>' +
        '<div class="foot"><b>' + WHO[state.role][0] + '</b>' + ROLES[state.role] + (state.role === 'owner' ? ' · sees all brands' : state.role === 'superadmin' ? ' · sees every customer' : state.role === 'customer' ? ' · your businesses only' : ' · one brand only') + '</div></nav>'

      var banners = ''
      if (state.kill && state.role === 'customer') banners += '<div class="banner danger"><b>You stopped everything.</b> Nothing is being worked on or published. Your plan and your data are kept.<a href="activity.html">Start again</a></div>'
      else if (state.kill) banners += '<div class="banner danger"><b>Kill switch is on for Aztek Global.</b> Waiting work is held and nothing is being sent.<a href="safety.html">Review and release</a></div>'
      if (state.shadow) banners += '<div class="banner info"><b>Shadow mode is on.</b> Everything is produced and approved as usual, and nothing is published.<a href="safety.html">Settings</a></div>'
      if (state.late && /owner|admin|approver/.test(state.role) && state.role !== 'customer') banners += '<div class="banner warn"><b>2 items are overdue for approval.</b> They stay unapproved and unpublished until someone decides.<a href="inbox.html?filter=overdue">Review overdue items</a></div>'

      var canStop = state.role === 'owner' || state.role === 'admin' || state.role === 'customer'
      var top = '<header class="topbar"><div class="where"><span>' + (state.role === 'customer' ? BIZ[state.biz || 0][0] : state.role === 'superadmin' ? 'Back office' : 'Aztek Global') + ' /</span> ' + (body.dataset.title || '') + '</div>' +
        '<span class="sample-tag" title="Every number, name and message on these screens is made up for the mockup">Sample data</span>' +
        '<div class="sp"></div>' +
        (canStop ? '<a class="stopbtn" href="' + (state.role === 'customer' ? 'activity.html#stop' : 'safety.html') + '" title="' + (state.role === 'customer' ? 'Stop every agent now. You confirm first, and you can start again.' : 'Stop activity') + '">' + (state.role === 'customer' ? 'Stop all' : 'Stop') + '</a>' : '') +
        (state.role === 'customer' ? '<button class="helpbtn" type="button" id="open-help" aria-haspopup="dialog">Help</button>' : '') +
        '<button class="iconbtn" type="button" aria-label="Notifications">' + icon('bell') + '<span class="pip">3</span></button>' +
        '<div class="userchip"><span class="avatar">' + WHO[state.role][1] + '</span><span>' + WHO[state.role][0].split(' (')[0] + '</span></div></header>'

      var sub = ''
      if (section && SUB[section]) {
        sub = '<nav class="subnav" aria-label="Section">' + SUB[section].map(function (s) {
          return '<a href="' + s[2] + '"' + (page === s[0] ? ' aria-current="page"' : '') + '>' + s[1] + '</a>'
        }).join('') + '</nav>'
      }

      var app = el('<div class="app">' + rail + '<div class="col">' + top + '<div class="banners">' + banners + '</div></div></div>')
      var col = app.querySelector('.col')
      main.classList.add('page')
      if (sub) main.insertBefore(el(sub), main.firstChild)
      col.appendChild(main)
      body.insertBefore(app, body.firstChild)
    }
    if (state.phone) body.classList.add('phone')
    if (layout !== 'site' && !THUMB) { addControls(); addPopup() }
    if (layout === 'app') { addTerms(); addHelp(); bindBiz() }
    addTour()
  }

  // ---------- plain-words help: the terms a customer meets, explained where they meet them ----------
  var TERMS = {
    SEO: 'Search engine optimisation: getting your website found on Google and Bing when people search.',
    AEO: 'Answer engine optimisation: making your pages the answer that Google and voice assistants show directly.',
    GEO: 'Generative engine optimisation: getting AI assistants such as Claude, ChatGPT and Gemini to name your business. Today we check Claude; others follow.',
    'AI credit': 'Money set aside for designs and videos made by AI tools such as Canva and Runway. You approve an estimate before anything is made.',
    'ad cap': 'The most that can be spent on ads on one platform in a month. You pay it to the platform, never to us.'
  }
  function addTerms() {
    var main = document.getElementById('content'); if (!main || state.role !== 'customer') return
    var done = {}
    var re = /\b(SEO|AEO|GEO|AI credit|ad cap)\b/
    var w = document.createTreeWalker(main, NodeFilter.SHOW_TEXT, { acceptNode: function (n) {
      var p = n.parentNode; if (!p || p.closest('a,button,select,option,textarea,script,style,.term,h1,.tag,th,table,.seg,.mh,.crumbs')) return NodeFilter.FILTER_REJECT
      return re.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT } })
    var nodes = []; while (w.nextNode()) nodes.push(w.currentNode)
    nodes.forEach(function (n) {
      var m = n.nodeValue.match(re); if (!m || done[m[1]]) return
      done[m[1]] = 1
      var after = n.splitText(m.index); after.nodeValue = after.nodeValue.slice(m[1].length)
      var t = document.createElement('span'); t.className = 'term'; t.tabIndex = 0; t.textContent = m[1]
      t.setAttribute('data-tip', TERMS[m[1]]); t.setAttribute('aria-label', m[1] + ': ' + TERMS[m[1]])
      n.parentNode.insertBefore(t, after)
    })
  }
  function addHelp() {
    var b = document.getElementById('open-help'); if (!b) return
    var d = el('<div class="drawer" role="dialog" aria-modal="true" aria-labelledby="hp-h"><div class="dw"><div class="dh"><h2 id="hp-h">How this works</h2><button type="button" class="btn sm ghost" id="hp-x">Close</button></div>' +
      '<ol class="hsteps"><li><b>You choose and pay</b>Pick services, see one price, pay monthly.</li><li><b>Agents do the work</b>They read, plan, write and design. Watch each one on Agents.</li><li><b>You approve</b>Nothing is posted, bought or made with AI money until you say yes on Approvals.</li><li><b>You see results</b>A report every week and every month. Spending shows every rupee.</li></ol>' +
      '<h3>Words we use</h3><dl class="gloss">' + Object.keys(TERMS).map(function (k) { return '<dt>' + k + '</dt><dd>' + TERMS[k] + '</dd>' }).join('') +
      '<dt>Checks</dt><dd>Before anything reaches you it is checked for wrong facts, promised results, rights to every picture, and your spend limits.</dd>' +
      '<dt>Your fee and your limit</dt><dd>Your monthly fee is paid up front and covers all the agents\' work. Your spending limit covers only what costs extra: AI content and ads.</dd>' +
      '<dt>Pause and Stop all</dt><dd>Pause holds one agent or service until you resume it. Stop all halts every agent and every ad at once. Your plan and your files are kept.</dd></dl>' +
      '<h3>Need a person?</h3><p class="small sub">Write to us from Account. A person replies within one working day (proposal).</p></div></div>')
    document.body.appendChild(d)
    function open(v) { d.classList.toggle('open', v); if (v) d.querySelector('#hp-x').focus() }
    b.addEventListener('click', function () { open(true) })
    d.querySelector('#hp-x').addEventListener('click', function () { open(false) })
    d.addEventListener('click', function (e) { if (e.target === d) open(false) })
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') open(false) })
  }
  // Pause / Resume on any customer screen: the button flips, the row says so, and the change can be undone
  document.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b || state.role !== 'customer') return
    var label = b.textContent.trim(); if (label !== 'Pause' && label !== 'Resume') return
    var row = b.closest('tr, article, li'), name = row && row.querySelector('b, h3')
    var who = name ? name.textContent.trim() : 'This'
    function set(paused) {
      b.textContent = paused ? 'Resume' : 'Pause'; b.classList.toggle('primary', paused)
      if (row) { row.classList.toggle('paused', paused); var st = row.querySelector('.st, .tag'); if (st) { if (!st.dataset.was) st.dataset.was = st.innerHTML; st.innerHTML = paused ? '<span class="dot off"></span>Paused' : st.dataset.was } }
    }
    var paused = label === 'Pause'; set(paused)
    window.mockToast(paused ? who + ' is paused. Nothing more is done or spent until you resume.' : who + ' has resumed.', function () { set(!paused) })
  })
  // a short message after an action, with Undo where the action can be undone
  window.mockToast = function (msg, undo) {
    var t = document.querySelector('.toast'); if (t) t.remove()
    t = el('<div class="toast" role="status"><span>' + msg + '</span>' + (undo ? '<button type="button">Undo</button>' : '') + '</div>')
    document.body.appendChild(t)
    if (undo) t.querySelector('button').addEventListener('click', function () { undo(); t.remove() })
    setTimeout(function () { if (t.parentNode) t.remove() }, 7000)
  }

  // a customer with several businesses: one sign-in, a switcher at the top of the menu
  function bizPicker() {
    var cur = BIZ[state.biz || 0]
    return '<div class="bizwrap"><button class="brandpick" type="button" id="bizbtn" aria-expanded="false" aria-haspopup="true"><span class="mark">' + cur[1] + '</span><span><small>Your business</small><strong>' + cur[0] + '</strong></span><span class="chev" aria-hidden="true">▾</span></button>' +
      '<div class="bizmenu" id="bizmenu" hidden><div class="small sub" style="padding:6px 10px">Switch business</div>' +
      BIZ.map(function (b, k) { return '<button type="button" data-biz="' + k + '"' + (k === (state.biz || 0) ? ' aria-current="true"' : '') + '><span class="mark">' + b[1] + '</span><span>' + b[0] + '</span>' + (b[2] ? '<span class="count">' + b[2] + '</span>' : '') + '</button>' }).join('') +
      '<a href="c-businesses.html">See all your businesses</a><a href="shop.html">Add a business</a></div></div>'
  }
  function bindBiz() {
    var b = document.getElementById('bizbtn'); if (!b) return
    var m = document.getElementById('bizmenu')
    b.addEventListener('click', function () { m.hidden = !m.hidden; b.setAttribute('aria-expanded', !m.hidden) })
    m.addEventListener('click', function (e) { var x = e.target.closest('[data-biz]'); if (!x) return; state.biz = +x.dataset.biz; save(); location.reload() })
    document.addEventListener('click', function (e) { if (!e.target.closest('.bizwrap')) { m.hidden = true; b.setAttribute('aria-expanded', 'false') } })
  }

  function addPopup() {
    var s = el('<div class="scrim" id="overdue-popup" role="dialog" aria-modal="true" aria-labelledby="od-h"><div class="modal">' +
      '<div class="mh"><h2 id="od-h">2 items are overdue for approval</h2><p class="muted small" style="margin-top:4px">Reminders were sent and the items were escalated. Nothing is approved or published until someone decides.</p></div>' +
      '<div class="mb"><ul class="od">' +
      '<li><span><b>Instagram post</b><br><span class="muted small">Why paint protection film is not a coating</span></span><span class="tag danger plain">Waiting 4 days</span></li>' +
      '<li><span><b>LinkedIn article</b><br><span class="muted small">What a certified studio does differently</span></span><span class="tag danger plain">Waiting 3 days</span></li>' +
      '</ul></div>' +
      '<div class="mf"><button class="btn" type="button" id="od-later">Later</button><a class="btn primary" href="inbox.html?filter=overdue">Review now</a></div></div></div>')
    document.body.appendChild(s)
    s.querySelector('#od-later').addEventListener('click', function () { s.classList.remove('open') })
    window.showOverduePopup = function () { s.classList.add('open'); s.querySelector('.btn.primary').focus() }
    if (new URLSearchParams(location.search).get('popup') === '1') window.showOverduePopup()
  }

  function addControls() {
    var c = el('<div class="mc"><button type="button" aria-expanded="false">Mockup controls</button><div class="box">' +
      '<div class="field"><label for="mc-role" class="small">Viewing as</label><select id="mc-role">' +
      Object.keys(ROLES).map(function (r) { return '<option value="' + r + '"' + (state.role === r ? ' selected' : '') + '>' + ROLES[r] + '</option>' }).join('') + '</select></div>' +
      '<label><input type="checkbox" id="mc-late"' + (state.late ? ' checked' : '') + '> Overdue banner and count</label>' +
      '<label><input type="checkbox" id="mc-kill"' + (state.kill ? ' checked' : '') + '> Kill switch is on</label>' +
      '<label><input type="checkbox" id="mc-shadow"' + (state.shadow ? ' checked' : '') + '> Shadow mode is on</label>' +
      '<label><input type="checkbox" id="mc-phone"' + (state.phone ? ' checked' : '') + '> Phone width</label>' +
      '<button class="btn sm" type="button" id="mc-pop">Show the overdue pop-up</button>' +
      '<p>Prototype aids only. They are not part of the product.</p></div></div>')
    document.body.appendChild(c)
    var btn = c.querySelector('button')
    btn.addEventListener('click', function () { c.classList.toggle('open'); btn.setAttribute('aria-expanded', c.classList.contains('open')) })
    function bind(id, key, isBool) {
      c.querySelector(id).addEventListener('change', function (e) { state[key] = isBool ? e.target.checked : e.target.value; save(); location.reload() })
    }
    bind('#mc-role', 'role', false); bind('#mc-late', 'late', true); bind('#mc-kill', 'kill', true)
    bind('#mc-shadow', 'shadow', true); bind('#mc-phone', 'phone', true)
    c.querySelector('#mc-pop').addEventListener('click', function () { window.showOverduePopup() })
  }

  window.mockState = state
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', shell)
  else shell()
})()
