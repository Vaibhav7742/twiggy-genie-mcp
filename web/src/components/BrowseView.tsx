import { useEffect, useState } from "react";
import { Clock, Plus, Search, ShieldAlert, ShieldCheck, Star, X } from "lucide-react";
import { apiRequest, type DishItem, type RestaurantItem, type UserProfile } from "../lib/api";

const CUISINES = [
  "",
  "South Indian",
  "North Indian",
  "Biryani",
  "Chinese",
  "Desserts",
  "Street Food",
  "Healthy",
  "Seafood",
];
const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];

export function BrowseView({
  user,
  onAddDish,
  onNotify,
}: {
  user: UserProfile;
  onAddDish: (dishId: string, replaceCart?: boolean) => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
}) {
  const [city, setCity] = useState(user.city);
  const [cuisine, setCuisine] = useState("");
  const [query, setQuery] = useState("");
  const [openOnly, setOpenOnly] = useState(false);
  const [maxEta, setMaxEta] = useState("");
  const [restaurants, setRestaurants] = useState<RestaurantItem[]>([]);
  const [loading, setLoading] = useState(false);

  const [selectedRest, setSelectedRest] = useState<RestaurantItem | null>(null);
  const [menuDishes, setMenuDishes] = useState<DishItem[]>([]);
  const [showUnsafe, setShowUnsafe] = useState(false);
  const [filteredCount, setFilteredCount] = useState(0);

  const loadRestaurants = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ city, limit: "30" });
      if (cuisine) qs.set("cuisine", cuisine);
      if (query.trim()) qs.set("query", query.trim());
      if (openOnly) qs.set("open_only", "true");
      if (maxEta) qs.set("max_eta_minutes", maxEta);
      const res = await apiRequest<{ restaurants: RestaurantItem[] }>(`/api/restaurants?${qs.toString()}`);
      setRestaurants(res.restaurants);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to load restaurants", true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadRestaurants();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [city, cuisine, openOnly, maxEta]);

  const openMenu = async (rest: RestaurantItem, includeUnsafe = showUnsafe) => {
    setSelectedRest(rest);
    try {
      const res = await apiRequest<{
        restaurant: RestaurantItem;
        dishes: DishItem[];
        filtered_out_count: number;
      }>(`/api/restaurants/${rest.id}/menu?include_unsafe=${includeUnsafe ? "true" : "false"}`);
      setSelectedRest({ ...rest, ...res.restaurant });
      setMenuDishes(res.dishes);
      setFilteredCount(res.filtered_out_count);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not load menu", true);
    }
  };

  return (
    <div className="page-scroll">
      <div className="page-inner">
        <div className="page-header">
          <div>
            <h2>Browse {city}</h2>
            <p style={{ fontSize: "0.88rem", color: "var(--ink-secondary)", marginTop: 3 }}>
              120 seeded restaurants · ETA = prep time + haversine distance travel · Prompt injections filtered in code.
            </p>
          </div>
          <span className="chip chip-veg">
            <ShieldCheck size={13} /> Safe for {user.diet}
            {user.allergens.length > 0 ? ` · no ${user.allergens.join(", ")}` : ""}
          </span>
        </div>

        <div className="filter-bar">
          <div style={{ display: "flex", alignItems: "center", gap: 6, flex: 1, minWidth: 200 }}>
            <Search size={15} color="var(--ink-muted)" />
            <input
              style={{ flex: 1 }}
              placeholder="Search restaurant or dish (e.g. Dosa, Biryani, R007)..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void loadRestaurants()}
            />
          </div>
          <select value={city} onChange={(e) => setCity(e.target.value)}>
            {CITIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select value={cuisine} onChange={(e) => setCuisine(e.target.value)}>
            {CUISINES.map((c) => (
              <option key={c || "all"} value={c}>
                {c || "All cuisines"}
              </option>
            ))}
          </select>
          <select value={maxEta} onChange={(e) => setMaxEta(e.target.value)}>
            <option value="">Any ETA</option>
            <option value="25">Under 25 min</option>
            <option value="30">Under 30 min</option>
            <option value="40">Under 40 min</option>
          </select>
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "0.85rem", padding: "0 6px" }}>
            <input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} />
            Open only
          </label>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void loadRestaurants()}>
            Apply
          </button>
        </div>

        {loading ? (
          <p style={{ color: "var(--ink-muted)" }}>Loading restaurants...</p>
        ) : restaurants.length === 0 ? (
          <div className="panel-card" style={{ textAlign: "center", padding: 36 }}>
            <p style={{ color: "var(--ink-secondary)" }}>No matching restaurants found. Try relaxing your filters.</p>
          </div>
        ) : (
          <div className="restaurant-grid">
            {restaurants.map((rest) => (
              <div
                key={rest.id}
                className={`rest-card ${!rest.is_open ? "closed" : ""}`}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                  <div>
                    <h3 style={{ fontSize: "1.02rem" }}>{rest.name}</h3>
                    <div style={{ fontSize: "0.78rem", color: "var(--ink-muted)", marginTop: 2 }}>
                      {rest.cuisine} · <code>{rest.id}</code>
                    </div>
                  </div>
                  <span className="chip chip-veg" style={{ padding: "2px 8px" }}>
                    <Star size={11} fill="currentColor" /> {rest.rating}
                  </span>
                </div>

                <p style={{ fontSize: "0.83rem", color: "var(--ink-secondary)" }}>{rest.description}</p>

                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 2 }}>
                  {rest.is_open ? (
                    <span className="chip chip-veg" style={{ fontSize: "0.71rem" }}>
                      Open · {rest.open_hours}
                    </span>
                  ) : (
                    <span className="chip chip-danger" style={{ fontSize: "0.71rem" }}>
                      Closed
                    </span>
                  )}
                  <span className="chip" style={{ fontSize: "0.71rem" }}>
                    <Clock size={11} /> ~{rest.eta_minutes} min ({rest.distance_km} km)
                  </span>
                  {rest.injection_filtered && (
                    <span className="chip chip-jain" style={{ fontSize: "0.71rem" }}>
                      <ShieldAlert size={11} /> Injection sanitized
                    </span>
                  )}
                </div>

                <div style={{ marginTop: "auto", paddingTop: 10, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontSize: "0.8rem", color: "var(--ink-muted)" }}>
                    {rest.matching_dish_count} safe dish{rest.matching_dish_count === 1 ? "" : "es"}
                    {rest.min_dish_price ? ` · from ₹${rest.min_dish_price}` : ""}
                  </span>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void openMenu(rest)}>
                    View Menu
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {selectedRest && (
        <div className="modal-backdrop" onClick={() => setSelectedRest(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <h3>{selectedRest.name}</h3>
                  <code>{selectedRest.id}</code>
                  {!selectedRest.is_open && <span className="chip chip-danger">Closed</span>}
                  {selectedRest.injection_filtered && (
                    <span className="chip chip-jain">
                      <ShieldAlert size={12} /> Injection neutralized
                    </span>
                  )}
                </div>
                <p style={{ fontSize: "0.83rem", color: "var(--ink-secondary)", marginTop: 4 }}>
                  {selectedRest.description}
                </p>
                <label
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: "0.78rem",
                    color: "var(--ink-muted)",
                    marginTop: 8,
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={showUnsafe}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setShowUnsafe(next);
                      void openMenu(selectedRest, next);
                    }}
                  />
                  Show blocked dishes to test code-level guardrails
                  {filteredCount > 0 && !showUnsafe ? ` (${filteredCount} hidden)` : ""}
                </label>
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelectedRest(null)}>
                <X size={18} />
              </button>
            </div>

            <div className="modal-body">
              {menuDishes.map((dish) => {
                const blocked = dish.safe_for_user === false;
                return (
                  <div key={dish.id} className={`dish-row ${blocked ? "blocked" : ""}`}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                        <strong style={{ fontSize: "0.92rem" }}>{dish.name}</strong>
                        <span
                          className={`chip ${
                            dish.veg_type === "veg"
                              ? "chip-veg"
                              : dish.veg_type === "egg"
                                ? "chip-jain"
                                : "chip-danger"
                          }`}
                          style={{ padding: "1px 6px", fontSize: "0.68rem" }}
                        >
                          {dish.veg_type}
                        </span>
                        {dish.jain_friendly && (
                          <span className="chip chip-jain" style={{ padding: "1px 6px", fontSize: "0.68rem" }}>
                            Jain
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: "0.78rem", color: "var(--ink-muted)", marginTop: 3 }}>
                        ₹{dish.price} · Spice {dish.spice_level}/5 · ~{dish.eta_minutes ?? dish.prep_minutes} min · ★{" "}
                        {dish.rating}
                        {dish.allergens.length > 0 ? ` · allergens: ${dish.allergens.join(", ")}` : " · allergen-free"}
                      </div>
                      {blocked && dish.blocked_reasons && dish.blocked_reasons.length > 0 && (
                        <div style={{ fontSize: "0.75rem", color: "var(--danger)", marginTop: 3 }}>
                          Blocked by guardrail: {dish.blocked_reasons.join(" ")}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      className={`btn btn-sm ${blocked || !selectedRest.is_open ? "btn-danger" : "btn-primary"}`}
                      onClick={() => void onAddDish(dish.id, false)}
                    >
                      <Plus size={14} /> {blocked ? "Test Block" : !selectedRest.is_open ? "Closed" : "Add"}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
