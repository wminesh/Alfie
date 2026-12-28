import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CalendarDays,
  Refrigerator,
  PackageCheck,
  BookOpen,
  ShoppingBasket,
  Users,
} from "lucide-react";
import { supabase } from "./lib/supabase";
import type {
  DailyCheckin,
  GroceryItem,
  HouseholdMember,
  HouseholdRule,
  LeftoverItem,
  PantryItem,
  RecipeItem,
  TabId,
  WeekBoardMeal,
} from "./types";

function getTodayIST(): string {
  const now = new Date();
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function formatDateLabel(isoDate: string, today: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  const label = d.toLocaleDateString("en-IN", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  if (isoDate === today) return `Today · ${label}`;
  if (isoDate === addDays(today, 1)) return `Tomorrow · ${label}`;
  return label;
}

const SLOT_ORDER: Record<string, number> = {
  breakfast: 0,
  lunch: 1,
  snack: 2,
  dinner: 3,
};

function statusBadgeClass(status: string): string {
  switch (status) {
    case "approved":
    case "confirmed":
    case "delivered":
    case "available":
    case "cooked":
      return "badge-green";
    case "proposed":
    case "suggested":
    case "low":
    case "ordered":
    case "reserved":
    case "pending":
      return "badge-amber";
    case "out":
    case "discarded":
    case "cancelled":
    case "skipped":
      return "badge-rose";
    default:
      return "badge-muted";
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>("week_board");
  const [members, setMembers] = useState<HouseholdMember[]>([]);
  const [rules, setRules] = useState<HouseholdRule[]>([]);
  const [checkins, setCheckins] = useState<DailyCheckin[]>([]);
  const [weekBoard, setWeekBoard] = useState<WeekBoardMeal[]>([]);
  const [leftovers, setLeftovers] = useState<LeftoverItem[]>([]);
  const [pantry, setPantry] = useState<PantryItem[]>([]);
  const [recipes, setRecipes] = useState<RecipeItem[]>([]);
  const [groceries, setGroceries] = useState<GroceryItem[]>([]);
  const [lastSynced, setLastSynced] = useState<string>("");
  const [realtimeStatus, setRealtimeStatus] = useState<string>("Connecting");
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const today = useMemo(() => getTodayIST(), []);
  const threeDayEnd = useMemo(() => addDays(today, 3), [today]);

  const fetchAll = useCallback(async () => {
    try {
      const [mRes, rRes, cRes, wRes, lRes, pRes, recRes, gRes] = await Promise.all([
        supabase.from("household_members").select("*").order("name"),
        supabase.from("household_rules").select("*").order("sort_order"),
        supabase
          .from("daily_checkins")
          .select("*")
          .order("checkin_date", { ascending: false })
          .limit(7),
        supabase
          .from("week_board")
          .select("*")
          .gte("plan_date", addDays(today, -1))
          .order("plan_date")
          .order("meal_slot"),
        supabase
          .from("leftovers")
          .select("*")
          .in("status", ["available", "reserved"])
          .order("expires_on", { ascending: true, nullsFirst: false }),
        supabase.from("pantry").select("*").order("category").order("item_name"),
        supabase.from("recipes").select("*").eq("active", true).order("name"),
        supabase
          .from("groceries")
          .select("*")
          .neq("status", "cancelled")
          .order("needed_by", { ascending: true, nullsFirst: false }),
      ]);

      const firstErr =
        mRes.error ||
        rRes.error ||
        cRes.error ||
        wRes.error ||
        lRes.error ||
        pRes.error ||
        recRes.error ||
        gRes.error;

      if (firstErr) {
        setError(firstErr.message);
      } else {
        setError(null);
        setMembers((mRes.data ?? []) as HouseholdMember[]);
        setRules((rRes.data ?? []) as HouseholdRule[]);
        setCheckins((cRes.data ?? []) as DailyCheckin[]);
        setWeekBoard((wRes.data ?? []) as WeekBoardMeal[]);
        setLeftovers((lRes.data ?? []) as LeftoverItem[]);
        setPantry((pRes.data ?? []) as PantryItem[]);
        setRecipes((recRes.data ?? []) as RecipeItem[]);
        setGroceries((gRes.data ?? []) as GroceryItem[]);
        setLastSynced(
          new Date().toLocaleTimeString("en-IN", {
            hour: "2-digit",
            minute: "2-digit",
          }),
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [today]);

  useEffect(() => {
    fetchAll();

    const channel = supabase
      .channel("alfie-board-live")
      .on(
        "postgres_changes",
        { event: "*", schema: "public" },
        () => {
          fetchAll();
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") setRealtimeStatus("Live");
        else if (status === "CHANNEL_ERROR") setRealtimeStatus("Offline");
        else setRealtimeStatus(status);
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchAll]);

  const todayCheckin = useMemo(
    () => checkins.find((c) => c.checkin_date === today) ?? checkins[0] ?? null,
    [checkins, today],
  );

  const groupedWeek = useMemo(() => {
    const map = new Map<string, WeekBoardMeal[]>();
    for (const meal of weekBoard) {
      const list = map.get(meal.plan_date) ?? [];
      list.push(meal);
      map.set(meal.plan_date, list);
    }
    for (const [k, list] of map.entries()) {
      list.sort((a, b) => (SLOT_ORDER[a.meal_slot] ?? 9) - (SLOT_ORDER[b.meal_slot] ?? 9));
      map.set(k, list);
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [weekBoard]);

  const groceriesWithin3Days = useMemo(
    () =>
      groceries.filter(
        (g) => !g.needed_by || g.needed_by <= threeDayEnd,
      ),
    [groceries, threeDayEnd],
  );

  const groceriesLater = useMemo(
    () =>
      groceries.filter(
        (g) => g.needed_by && g.needed_by > threeDayEnd,
      ),
    [groceries, threeDayEnd],
  );

  const tabs: Array<{ id: TabId; label: string; count: number; icon: typeof CalendarDays }> = [
    { id: "week_board", label: "Week Board", count: weekBoard.length, icon: CalendarDays },
    { id: "leftovers", label: "Leftovers", count: leftovers.length, icon: Refrigerator },
    { id: "pantry", label: "Pantry", count: pantry.length, icon: PackageCheck },
    { id: "recipes", label: "Recipes", count: recipes.length, icon: BookOpen },
    { id: "groceries", label: "Groceries", count: groceries.length, icon: ShoppingBasket },
    { id: "household", label: "Household", count: rules.filter((r) => r.active).length, icon: Users },
  ];

  return (
    <div className="app-shell">
      <header className="header">
        <div>
          <h1 className="brand-title">Alfie</h1>
          <p className="brand-subtitle">
            Read-only kitchen board · Planned &amp; updated by Muse via MCP
          </p>
        </div>
        <div className="live-pill" aria-live="polite">
          <span className="live-dot" />
          <span>{realtimeStatus}</span>
          {lastSynced && <span>· Synced {lastSynced}</span>}
        </div>
      </header>

      {error && (
        <div className="checkin-banner" style={{ borderColor: "var(--rose)" }}>
          <span>Unable to load board: {error}</span>
        </div>
      )}

      <section className="checkin-banner">
        <div>
          <div className="meal-slot-label">
            Daily Check-in · {todayCheckin ? formatDateLabel(todayCheckin.checkin_date, today) : formatDateLabel(today, today)}
          </div>
          <div className="meal-title" style={{ marginBottom: 2 }}>
            {todayCheckin?.summary ||
              "Waiting for Muse's 9 AM check-in & meal suggestion"}
          </div>
          {todayCheckin?.who_is_eating &&
            Object.keys(todayCheckin.who_is_eating).length > 0 && (
              <div className="meta-row">
                {Object.entries(todayCheckin.who_is_eating).map(([slot, who]) => (
                  <span key={slot} className="badge badge-muted">
                    {slot}: {Array.isArray(who) ? who.join(", ") : String(who)}
                  </span>
                ))}
              </div>
            )}
        </div>
        <span className={`badge ${statusBadgeClass(todayCheckin?.status ?? "pending")}`}>
          {todayCheckin?.status ?? "pending"}
        </span>
      </section>

      <nav className="tabs" aria-label="Alfie views">
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              className={`tab-btn ${activeTab === t.id ? "active" : ""}`}
              onClick={() => setActiveTab(t.id)}
            >
              <Icon size={15} />
              <span>{t.label}</span>
              <span className="tab-count">{t.count}</span>
            </button>
          );
        })}
      </nav>

      {loading ? (
        <div className="empty-state">Loading household board…</div>
      ) : (
        <>
          {activeTab === "week_board" && (
            <section>
              {groupedWeek.length === 0 ? (
                <div className="empty-state">
                  No meals on the week board yet. Ask Muse to propose today&apos;s plan.
                </div>
              ) : (
                <div className="grid-cards">
                  {groupedWeek.map(([date, meals]) => (
                    <article
                      key={date}
                      className={`card ${date === today ? "card-today" : ""}`}
                    >
                      <div className="card-header">
                        <strong className="serif" style={{ fontSize: "1.05rem" }}>
                          {formatDateLabel(date, today)}
                        </strong>
                        <span className="badge badge-muted">{meals.length} meals</span>
                      </div>
                      {meals.map((m) => (
                        <div key={m.id} className="meal-slot-row">
                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: 8,
                            }}
                          >
                            <span className="meal-slot-label">{m.meal_slot}</span>
                            <span className={`badge ${statusBadgeClass(m.status)}`}>
                              {m.status}
                            </span>
                          </div>
                          <div className="meal-title">{m.title}</div>
                          <div className="meta-row">
                            <span className={`badge ${m.is_veg ? "badge-green" : "badge-amber"}`}>
                              {m.is_veg ? "Veg" : "Non-Veg"}
                            </span>
                            <span className="badge badge-blue">{m.source_type}</span>
                            {m.who_eating.length > 0 && (
                              <span>Eating: {m.who_eating.join(", ")}</span>
                            )}
                            {m.cook_assigned && <span>· Cook: {m.cook_assigned}</span>}
                          </div>
                          {m.notes && (
                            <p
                              style={{
                                margin: "6px 0 0",
                                fontSize: "0.8rem",
                                color: "var(--text-muted)",
                              }}
                            >
                              {m.notes}
                            </p>
                          )}
                        </div>
                      ))}
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {activeTab === "leftovers" && (
            <section>
              {leftovers.length === 0 ? (
                <div className="empty-state">No active leftovers logged in fridge or freezer.</div>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Dish</th>
                        <th>Portions</th>
                        <th>Storage</th>
                        <th>Cooked</th>
                        <th>Use By</th>
                        <th>Status</th>
                        <th>Notes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {leftovers.map((item) => (
                        <tr key={item.id}>
                          <td>
                            <strong>{item.dish_name}</strong>{" "}
                            <span
                              className={`badge ${item.is_veg ? "badge-green" : "badge-amber"}`}
                              style={{ marginLeft: 6 }}
                            >
                              {item.is_veg ? "Veg" : "Non-Veg"}
                            </span>
                          </td>
                          <td>{item.portions}</td>
                          <td>{item.storage}</td>
                          <td>{item.cooked_date}</td>
                          <td>{item.expires_on ?? "—"}</td>
                          <td>
                            <span className={`badge ${statusBadgeClass(item.status)}`}>
                              {item.status}
                            </span>
                          </td>
                          <td style={{ color: "var(--text-muted)" }}>{item.notes ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {activeTab === "pantry" && (
            <section>
              {pantry.length === 0 ? (
                <div className="empty-state">No pantry items confirmed yet.</div>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Item</th>
                        <th>Category</th>
                        <th>Quantity</th>
                        <th>Stock Status</th>
                        <th>Notes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pantry.map((item) => (
                        <tr key={item.id}>
                          <td>
                            <strong>{item.item_name}</strong>
                          </td>
                          <td style={{ textTransform: "capitalize" }}>{item.category}</td>
                          <td>{item.quantity ?? "—"}</td>
                          <td>
                            <span className={`badge ${statusBadgeClass(item.stock_status)}`}>
                              {item.stock_status}
                            </span>
                          </td>
                          <td style={{ color: "var(--text-muted)" }}>{item.notes ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {activeTab === "recipes" && (
            <section>
              {recipes.length === 0 ? (
                <div className="empty-state">No recipes added yet.</div>
              ) : (
                <div className="grid-cards">
                  {recipes.map((r) => (
                    <article key={r.id} className="card">
                      <div className="card-header">
                        <strong className="serif" style={{ fontSize: "1.05rem" }}>
                          {r.name}
                        </strong>
                        <span className={`badge ${r.is_veg ? "badge-green" : "badge-amber"}`}>
                          {r.is_veg ? "Veg" : "Non-Veg"}
                        </span>
                      </div>
                      <div className="meta-row" style={{ marginBottom: 10 }}>
                        {r.meal_types.map((mt) => (
                          <span key={mt} className="badge badge-muted">
                            {mt}
                          </span>
                        ))}
                        {r.prep_time_mins && <span>· {r.prep_time_mins} mins</span>}
                        <span>· {r.default_servings} servings</span>
                      </div>
                      {r.ingredients.length > 0 && (
                        <div style={{ fontSize: "0.84rem", marginBottom: 8 }}>
                          <strong>Ingredients:</strong>{" "}
                          {r.ingredients
                            .map((ing) => (ing.qty ? `${ing.name} (${ing.qty})` : ing.name))
                            .join(", ")}
                        </div>
                      )}
                      {r.tags.length > 0 && (
                        <div className="tag-list">
                          {r.tags.map((tag) => (
                            <span key={tag} className="badge badge-blue">
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}
                      {r.notes && (
                        <p
                          style={{
                            margin: "8px 0 0",
                            fontSize: "0.8rem",
                            color: "var(--text-muted)",
                          }}
                        >
                          {r.notes}
                        </p>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {activeTab === "groceries" && (
            <section style={{ display: "grid", gap: 24 }}>
              <div>
                <h2 className="section-title">
                  Order Window (Next 3 Days · through {threeDayEnd})
                </h2>
                {groceriesWithin3Days.length === 0 ? (
                  <div className="empty-state">
                    Nothing needed within the 3-day ordering window.
                  </div>
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Item</th>
                          <th>Qty</th>
                          <th>Category</th>
                          <th>Needed By</th>
                          <th>Status</th>
                          <th>Notes</th>
                        </tr>
                      </thead>
                      <tbody>
                        {groceriesWithin3Days.map((g) => (
                          <tr key={g.id}>
                            <td>
                              <strong>{g.item_name}</strong>
                            </td>
                            <td>{g.quantity ?? "—"}</td>
                            <td style={{ textTransform: "capitalize" }}>{g.category}</td>
                            <td>{g.needed_by ?? "ASAP"}</td>
                            <td>
                              <span className={`badge ${statusBadgeClass(g.status)}`}>
                                {g.status}
                              </span>
                            </td>
                            <td style={{ color: "var(--text-muted)" }}>{g.notes ?? "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {groceriesLater.length > 0 && (
                <div>
                  <h2 className="section-title">Beyond 3-Day Window (Hold)</h2>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Item</th>
                          <th>Qty</th>
                          <th>Needed By</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {groceriesLater.map((g) => (
                          <tr key={g.id}>
                            <td>{g.item_name}</td>
                            <td>{g.quantity ?? "—"}</td>
                            <td>{g.needed_by}</td>
                            <td>
                              <span className={`badge ${statusBadgeClass(g.status)}`}>
                                {g.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </section>
          )}

          {activeTab === "household" && (
            <section style={{ display: "grid", gap: 24 }}>
              <div>
                <h2 className="section-title">Household Members</h2>
                <div className="grid-cards">
                  {members.map((m) => (
                    <article key={m.id} className="card">
                      <div className="card-header">
                        <strong className="serif" style={{ fontSize: "1.1rem" }}>
                          {m.name}
                        </strong>
                        <span className="badge badge-muted">{m.role}</span>
                      </div>
                      <div style={{ fontSize: "0.86rem", display: "grid", gap: 6 }}>
                        <div>
                          <strong>Office days:</strong>{" "}
                          {m.office_days.length > 0 ? m.office_days.join(", ") : "None / flexible"}
                        </div>
                        <div>
                          <strong>Excluded:</strong>{" "}
                          {m.excluded_ingredients.length > 0
                            ? m.excluded_ingredients.join(", ")
                            : "None"}
                        </div>
                        {m.dietary_notes && (
                          <div style={{ color: "var(--text-muted)" }}>{m.dietary_notes}</div>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              </div>

              <div>
                <h2 className="section-title">Active Household Rules (Managed by Muse)</h2>
                <div className="grid-cards">
                  {rules.map((r) => (
                    <article key={r.id} className="card">
                      <div className="card-header">
                        <strong>{r.title}</strong>
                        <span className="badge badge-blue">{r.category}</span>
                      </div>
                      <p
                        style={{
                          margin: "0 0 8px",
                          fontSize: "0.86rem",
                          color: "var(--text-muted)",
                        }}
                      >
                        {r.description}
                      </p>
                      <code
                        style={{
                          display: "block",
                          fontSize: "0.75rem",
                          background: "var(--surface-muted)",
                          padding: "6px 8px",
                          borderRadius: 8,
                          overflowX: "auto",
                        }}
                      >
                        {JSON.stringify(r.config)}
                      </code>
                    </article>
                  ))}
                </div>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
