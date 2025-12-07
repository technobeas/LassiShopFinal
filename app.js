// app.js (module) - no auth / no sign-in UX
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.4.0/firebase-app.js";
import {
  getFirestore,
  collection,
  query,
  orderBy,
  onSnapshot,
  addDoc,
} from "https://www.gstatic.com/firebasejs/10.4.0/firebase-firestore.js";

/* Firebase config */
const firebaseConfig = {
  apiKey: "AIzaSyDtN1lA_IexrAqi_MGZFNyQE9FobkEMuZM",
  authDomain: "lassishop-f4a91.firebaseapp.com",
  databaseURL: "https://lassishop-f4a91-default-rtdb.firebaseio.com",
  projectId: "lassishop-f4a91",
  storageBucket: "lassishop-f4a91.firebasestorage.app",
  messagingSenderId: "789769747452",
  appId: "1:789769747452:web:eecedf47bc81a71f9a5079",
  measurementId: "G-V99HP58WJ0",
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

/* Table-from-URL: store table in sessionStorage */
(function initTableFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const t = params.get("table");
    if (t && t.toString().trim()) {
      sessionStorage.setItem("kds_table", t.toString().trim());
    }
  } catch (e) {
    // ignore URL errors
  }
})();

/* DOM refs */
const popularContainer = document.getElementById("popular-container");
const categoryContainer = document.getElementById("category-container");
const allContainer = document.getElementById("all-container");
const searchInput = document.getElementById("search-input");
const cartSummaryEl = document.getElementById("cartSummary");
const cartList = document.getElementById("cartList");
const cartTotalEl = document.getElementById("cartTotal");
const cartETAEl = document.getElementById("cartETA");
const openCartBtn = document.getElementById("open-cart");
const drawer = document.getElementById("drawer");
const drawerOverlay = document.getElementById("drawer-overlay");
const closeDrawerBtn = document.getElementById("close-drawer");
const clearCartBtn = document.getElementById("clearCart");
const placeOrderBtn = document.getElementById("placeOrder");
const paginationEl = document.getElementById("pagination");

/* State */
let allData = [];
let hiddenMap = new Map();
let selectedCategory = "";
let filtered = [];
let currentPage = 1;
const itemsPerPage = 9;

/* Cart in session */
let CART = JSON.parse(sessionStorage.getItem("jc_cart") || "[]");
function saveCart() {
  sessionStorage.setItem("jc_cart", JSON.stringify(CART));
}
function cartCount() {
  return CART.reduce((s, i) => s + i.qty, 0);
}

/* Utils */
const priceFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});
function formatPrice(n) {
  try {
    return priceFormatter.format(Math.round(n));
  } catch (e) {
    return "";
  }
}
function escapeHtml(s) {
  if (!s) return "";
  return String(s).replace(
    /[&<>"']/g,
    (ch) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[
        ch
      ])
  );
}
function toast(msg, ms = 2500) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

/* ETA helpers */
function parsePrepMinutes(prepStr) {
  if (!prepStr) return 0;
  const m = String(prepStr).match(/(\d+)\s*(min|mins|minutes)?/i);
  if (m) return Number(m[1]);
  const m2 = String(prepStr).match(/(\d+)/);
  return m2 ? Number(m2[1]) : 0;
}
const DEFAULT_KITCHEN_CONCURRENCY = 3;
const DEFAULT_BUFFER_MIN = 2;
function computeCartETA(
  cart,
  concurrency = DEFAULT_KITCHEN_CONCURRENCY,
  bufferMin = DEFAULT_BUFFER_MIN
) {
  if (!Array.isArray(cart) || cart.length === 0)
    return { totalMins: 0, label: "—" };
  const perItem = cart.map((it) => {
    const item = allData.find((d) => d.id === it.id);
    const mins = item ? parsePrepMinutes(item.prep) : 0;
    return { id: it.id, qty: it.qty, prep: Math.max(0, Number(mins) || 0) };
  });
  const totalWork = perItem.reduce((s, x) => s + x.prep * x.qty, 0);
  const maxPrep = perItem.reduce((m, x) => Math.max(m, x.prep), 0);
  const K = Math.max(1, Math.floor(concurrency));
  if (totalWork <= 0) return { totalMins: 0, label: "—" };
  let extra = 0;
  if (totalWork > maxPrep) extra = Math.ceil((totalWork - maxPrep) / K);
  const etaMinutes = maxPrep + extra + Math.max(0, Math.floor(bufferMin));
  const target = new Date(Date.now() + etaMinutes * 60000);
  return {
    totalMins: etaMinutes,
    label: `${etaMinutes} min (approx ${target.toLocaleTimeString()})`,
  };
}

/* Firestore listeners */
const itemsCol = collection(db, "items");
const itemsQuery = query(itemsCol, orderBy("name"));

onSnapshot(
  itemsQuery,
  (snap) => {
    allData = snap.docs.map((d) => {
      const data = d.data() || {};
      return {
        id: String(d.id),
        name: data.name || "Untitled",
        price: Number(data.price || 0),
        image: data.image || "owl-logo.webp",
        category: data.category || "",
        description: data.description || "",
        prep: data.prep || data.preparation || "",
        popular: !!data.popular,
        tags: Array.isArray(data.tags)
          ? data.tags
          : typeof data.tags === "string"
          ? data.tags.split(",").map((s) => s.trim())
          : [],
      };
    });

    // hidden flags from same snapshot
    hiddenMap.clear();
    for (const d of snap.docs) {
      const id = String(d.id);
      const data = d.data() || {};
      hiddenMap.set(id, !!data.hidden);
    }

    // If hidden items are in cart, remove them and notify
    const removed = CART.filter((ci) => hiddenMap.get(String(ci.id)));
    if (removed.length) {
      CART = CART.filter((ci) => !hiddenMap.get(String(ci.id)));
      saveCart();
      renderCart();
      const names = removed.map((r) => r.name).slice(0, 10);
      toast(`Removed unavailable from cart: ${names.join(", ")}`, 3500);
    }

    populateCategories();
    renderPopular();
    applyFilters();
    renderCart();
  },
  (err) => {
    console.error("items snapshot error", err);
    toast("Failed to load menu items");
  }
);

/* Rendering helpers */
function populateCategories() {
  const cats = Array.from(new Set(allData.map((i) => i.category))).filter(
    Boolean
  );
  if (!categoryContainer) return;
  categoryContainer.innerHTML = "";
  cats.forEach((cat) => {
    const btn = document.createElement("div");
    btn.className = "category-btn";
    const imgSrc =
      (allData.find((x) => x.category === cat) || {}).image || "owl-logo.webp";
    btn.innerHTML = `<div class="category-circle"></div><div class="category-label">${escapeHtml(
      cat
    )}</div>`;
    const circle = btn.querySelector(".category-circle");
    const img = document.createElement("img");
    img.src = imgSrc;
    img.alt = cat;
    circle.appendChild(img);
    btn.addEventListener("click", () => {
      selectedCategory = selectedCategory === cat ? "" : cat;
      document
        .querySelectorAll(".category-btn")
        .forEach((b) => b.classList.remove("active"));
      if (selectedCategory) btn.classList.add("active");
      applyFilters();
    });
    categoryContainer.appendChild(btn);
  });
}

function createCard(item) {
  const card = document.createElement("div");
  card.className = "card";
  card.dataset.id = item.id;

  const imgWrap = document.createElement("div");
  imgWrap.className = "img-wrap";
  const img = document.createElement("img");
  img.alt = item.name;
  img.src = item.image || "owl-logo.webp";
  img.onerror = () => (img.src = "owl-logo.webp");
  imgWrap.appendChild(img);

  const pricePill = document.createElement("div");
  pricePill.className = "price-pill";
  pricePill.textContent = formatPrice(item.price || 0);
  imgWrap.appendChild(pricePill);

  const isHidden = !!hiddenMap.get(String(item.id));
  if (isHidden) {
    const overlay = document.createElement("div");
    Object.assign(overlay.style, {
      position: "absolute",
      inset: "0",
      background:
        "linear-gradient(180deg, rgba(255,255,255,0.35), rgba(255,255,255,0.6))",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      fontWeight: "800",
      color: "#9b1b1b",
      fontSize: "14px",
      textTransform: "uppercase",
      letterSpacing: "0.6px",
      pointerEvents: "none",
    });
    overlay.textContent = "Unavailable";
    imgWrap.appendChild(overlay);
  }

  if (item.popular) {
    const badge = document.createElement("div");
    badge.className = "card-badge";
    badge.textContent = "Popular";
    imgWrap.appendChild(badge);
  }

  const content = document.createElement("div");
  content.className = "card-content";
  const title = document.createElement("h3");
  title.className = "card-title";
  title.textContent = item.name;
  const meta = document.createElement("div");
  meta.className = "card-meta";
  meta.innerHTML = `<p>${escapeHtml(item.description || "")}${
    item.prep ? " • " + escapeHtml(item.prep) : ""
  }</p>`;

  const bottom = document.createElement("div");
  bottom.className = "bottom-row";
  const addBtn = document.createElement("button");
  addBtn.className = "add-btn";
  addBtn.innerHTML = "Add";
  addBtn.setAttribute("aria-label", `Add ${item.name} to cart`);
  if (isHidden) {
    addBtn.disabled = true;
    addBtn.textContent = "Unavailable";
    addBtn.style.opacity = "0.8";
    addBtn.style.cursor = "not-allowed";
  } else {
    // instant add (no sign-in)
    addBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      addToCart(item);
    });
  }
  bottom.appendChild(addBtn);

  content.appendChild(title);
  content.appendChild(meta);
  content.appendChild(bottom);
  card.appendChild(imgWrap);
  card.appendChild(content);
  return card;
}

function renderPopular() {
  if (!popularContainer) return;
  popularContainer.innerHTML = "";
  const popularItems = allData.filter((i) => i.popular);
  popularItems.forEach((it) => {
    const c = createCard(it);
    c.classList.add("popular-card");
    c.style.minWidth = "240px";
    popularContainer.appendChild(c);
  });
}

function renderAll(data) {
  if (!allContainer) return;
  allContainer.innerHTML = "";
  const start = (currentPage - 1) * itemsPerPage;
  const pageItems = data.slice(start, start + itemsPerPage);
  if (!pageItems.length) {
    allContainer.innerHTML =
      '<div class="empty-msg">No items matched your search.</div>';
    renderPagination(data.length);
    return;
  }
  pageItems.forEach((it) => allContainer.appendChild(createCard(it)));
  renderPagination(data.length);
}

function renderPagination(total) {
  if (!paginationEl) return;
  paginationEl.innerHTML = "";
  const totalPages = Math.max(1, Math.ceil(total / itemsPerPage));
  if (totalPages <= 1) return;
  for (let i = 1; i <= totalPages; i++) {
    const b = document.createElement("button");
    b.textContent = i;
    if (i === currentPage) b.classList.add("active");
    b.addEventListener("click", () => {
      currentPage = i;
      renderAll(filtered.length ? filtered : allData);
      window.scrollTo({ top: 200, behavior: "smooth" });
    });
    paginationEl.appendChild(b);
  }
}

/* Search / filter */
function debounce(fn, wait) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn.apply(this, args), wait);
  };
}
const debouncedApply = debounce(() => applyFilters(), 180);
function applyFilters() {
  const q = (searchInput?.value || "").trim().toLowerCase();
  filtered = allData.filter((item) => {
    const matchCat = selectedCategory
      ? item.category === selectedCategory
      : true;
    const inName = item.name && item.name.toLowerCase().includes(q);
    const inDesc =
      item.description && item.description.toLowerCase().includes(q);
    const inPrep = item.prep && item.prep.toLowerCase().includes(q);
    const inTags =
      item.tags && item.tags.some((t) => t.toLowerCase().includes(q));
    const tokens = q.split(/\s+/).filter(Boolean);
    const tokenMatch = tokens.length
      ? tokens.every((tk) =>
          [
            item.name,
            item.description,
            item.prep,
            (item.tags || []).join(" "),
          ].some((field) =>
            String(field || "")
              .toLowerCase()
              .includes(tk)
          )
        )
      : true;
    const matchSearch = q
      ? inName || inDesc || inPrep || inTags || tokenMatch
      : true;
    return matchCat && matchSearch;
  });
  currentPage = 1;
  renderAll(filtered.length ? filtered : allData);
}

/* Cart logic */
function updateCartBadgeAndSummary() {
  const cartSummary = cartSummaryEl;
  if (!cartSummary) return;
  const count = cartCount();
  if (count === 0) {
    cartSummary.textContent = "";
    cartSummary.setAttribute("aria-hidden", "true");
  } else {
    const total = CART.reduce((s, i) => s + i.price * i.qty, 0);
    cartSummary.textContent = `${count} • ${priceFormatter.format(total)}`;
    cartSummary.setAttribute("aria-hidden", "false");
  }
}

function addToCart(item) {
  if (hiddenMap.get(String(item.id))) {
    toast(`"${item.name}" is currently unavailable`);
    return;
  }
  const existing = CART.find((c) => c.id === item.id);
  if (existing) existing.qty += 1;
  else CART.push({ id: item.id, name: item.name, price: item.price, qty: 1 });
  saveCart();
  renderCart();
}

function renderCart() {
  if (!cartList || !cartTotalEl || !cartETAEl) return;
  cartList.innerHTML = "";
  if (!CART.length) {
    cartList.innerHTML = '<div class="small">Your cart is empty</div>';
    cartTotalEl.textContent = "₹0";
    cartETAEl.textContent = "ETA: —";
    updateCartBadgeAndSummary();
    return;
  }

  CART.forEach((c, idx) => {
    const item = allData.find((d) => d.id === c.id) || {};
    const div = document.createElement("div");
    div.className = "cart-item";
    div.innerHTML = `
      <div style="flex:1">
        <strong>${escapeHtml(c.name)}</strong>
        <div class="small">₹${c.price} × ${c.qty} • ${
      item.prep ? escapeHtml(item.prep) : ""
    }</div>
      </div>
      <div style="display:flex;gap:6px;align-items:center">
        <button class="qty-dec" data-idx="${idx}" title="Decrease">−</button>
        <input type="number" min="1" value="${
          c.qty
        }" data-idx="${idx}" style="width:56px;padding:6px;border-radius:6px;border:1px solid rgba(17,17,17,0.06)"/>
        <button class="qty-inc" data-idx="${idx}" title="Increase">+</button>
        <button class="remove" data-idx="${idx}" style="background:#fff;color:#333;border-radius:6px;padding:6px 8px">Remove</button>
      </div>
    `;
    cartList.appendChild(div);
  });

  cartList.querySelectorAll('input[type="number"]').forEach((inp) =>
    inp.addEventListener("change", (e) => {
      const idx = Number(e.target.dataset.idx);
      const val = Math.max(1, Number(e.target.value || 1));
      CART[idx].qty = val;
      saveCart();
      renderCart();
    })
  );

  cartList.querySelectorAll(".qty-dec").forEach((b) =>
    b.addEventListener("click", (e) => {
      const idx = Number(e.currentTarget.dataset.idx);
      CART[idx].qty = Math.max(1, CART[idx].qty - 1);
      saveCart();
      renderCart();
    })
  );
  cartList.querySelectorAll(".qty-inc").forEach((b) =>
    b.addEventListener("click", (e) => {
      const idx = Number(e.currentTarget.dataset.idx);
      CART[idx].qty = CART[idx].qty + 1;
      saveCart();
      renderCart();
    })
  );
  cartList.querySelectorAll(".remove").forEach((b) =>
    b.addEventListener("click", (e) => {
      const idx = Number(e.currentTarget.dataset.idx);
      CART.splice(idx, 1);
      saveCart();
      renderCart();
    })
  );

  const total = CART.reduce((s, i) => s + i.price * i.qty, 0);
  cartTotalEl.textContent = `₹${total}`;
  const eta = computeCartETA(CART);
  cartETAEl.textContent = "ETA: " + eta.label;
  updateCartBadgeAndSummary();
}

/* Drawer behaviour */
function openDrawer() {
  if (!drawer) return;
  drawer.classList.add("open");
  drawerOverlay?.classList.add("active");
  document.body.classList.add("drawer-open");
  drawer.removeAttribute("aria-hidden");
  drawer.setAttribute("aria-modal", "true");
  lockBodyScroll();
}
function closeDrawer() {
  if (!drawer) return;
  drawer.classList.remove("open");
  drawerOverlay?.classList.remove("active");
  document.body.classList.remove("drawer-open");
  drawer.setAttribute("aria-hidden", "true");
  drawer.setAttribute("aria-modal", "false");
  unlockBodyScroll();
}

/* small body lock helpers */
function lockBodyScroll() {
  const doc = document.documentElement;
  const scrollY = window.scrollY || window.pageYOffset || 0;
  doc.style.setProperty("--saved-scroll-y", `${scrollY}`);
  document.body.style.position = "fixed";
  document.body.style.top = `-${scrollY}px`;
  document.body.style.left = "0";
  document.body.style.right = "0";
  document.body.style.overflow = "hidden";
  document.body.classList.add("no-scroll-when-drawer");
}
function unlockBodyScroll() {
  const doc = document.documentElement;
  const saved =
    parseInt(getComputedStyle(doc).getPropertyValue("--saved-scroll-y")) || 0;
  document.body.style.position = "";
  document.body.style.top = "";
  document.body.style.left = "";
  document.body.style.right = "";
  document.body.style.overflow = "";
  document.body.classList.remove("no-scroll-when-drawer");
  window.scrollTo(0, saved);
}

if (openCartBtn)
  openCartBtn.addEventListener("click", (e) => {
    e.preventDefault();
    openDrawer();
  });
if (closeDrawerBtn)
  closeDrawerBtn.addEventListener("click", (e) => {
    e.preventDefault();
    closeDrawer();
  });
if (drawerOverlay)
  drawerOverlay.addEventListener("click", (e) => {
    e.preventDefault();
    closeDrawer();
  });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && drawer && drawer.classList.contains("open"))
    closeDrawer();
});

/* Place order (no auth) */
const ordersColRef = collection(db, "orders");
let isPlacing = false;
if (placeOrderBtn) {
  placeOrderBtn.addEventListener("click", async () => {
    if (isPlacing) return;
    if (!CART.length) {
      toast("Cart empty");
      return;
    }

    isPlacing = true;
    placeOrderBtn.disabled = true;
    const originalText = placeOrderBtn.textContent;
    placeOrderBtn.textContent = "Placing…";
    const etaObj = computeCartETA(CART);

    // USE SESSION TABLE HERE (fallback to TAKEAWAY)
    const selectedTable = sessionStorage.getItem("kds_table") || "TAKEAWAY";

    const order = {
      table: selectedTable,
      items: CART.map((c) => ({
        id: c.id,
        name: c.name,
        qty: c.qty,
        price: c.price,
      })),
      created: new Date().toISOString(),
      status: "Pending",
      paid: false,
      etaMinutes: etaObj.totalMins,
      etaLabel: etaObj.label,
      // no userId/userEmail since auth is removed
      userId: null,
      userEmail: null,
    };
    try {
      const ref = await addDoc(ordersColRef, order);
      toast(
        ref?.id
          ? `Order placed — #${ref.id} • ETA ${etaObj.label}`
          : `Order placed — ETA ${etaObj.label}`,
        4500
      );
      CART = [];
      saveCart();
      renderCart();
      setTimeout(() => closeDrawer(), 600);
    } catch (err) {
      console.error("order failed", err);
      toast("Failed to place order — try again");
    } finally {
      isPlacing = false;
      placeOrderBtn.disabled = false;
      placeOrderBtn.textContent = originalText;
    }
  });
}

if (clearCartBtn)
  clearCartBtn.addEventListener("click", () => {
    CART = [];
    saveCart();
    renderCart();
    toast("Cart cleared");
  });

/* Wire search */
if (searchInput) searchInput.addEventListener("input", debouncedApply);

/* Init */
function initUI() {
  populateCategories();
  renderPopular();
  applyFilters();
  renderCart();
}
initUI();

/* expose debug */
window.customerApp = {
  getAllData: () => allData,
  getCart: () => CART,
  renderCart,
  renderAll,
};
