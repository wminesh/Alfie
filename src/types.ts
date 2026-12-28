export type TabId =
  | "week_board"
  | "leftovers"
  | "pantry"
  | "recipes"
  | "groceries"
  | "household";

export interface HouseholdMember {
  id: string;
  name: string;
  role: string;
  office_days: string[];
  dietary_notes: string | null;
  excluded_ingredients: string[];
  active: boolean;
}

export interface HouseholdRule {
  id: string;
  rule_key: string;
  title: string;
  category: string;
  description: string;
  config: Record<string, unknown>;
  active: boolean;
  sort_order: number;
}

export interface DailyCheckin {
  id: string;
  checkin_date: string;
  status: "pending" | "suggested" | "approved" | "completed";
  who_is_eating: Record<string, string[]>;
  summary: string | null;
  approved_at: string | null;
  approved_by: string | null;
}

export interface WeekBoardMeal {
  id: string;
  plan_date: string;
  meal_slot: "breakfast" | "lunch" | "dinner" | "snack";
  title: string;
  recipe_id: string | null;
  who_eating: string[];
  cook_assigned: string | null;
  source_type: "fresh" | "leftover" | "rotation" | "no_cook" | "eat_out";
  status: "proposed" | "approved" | "cooked" | "skipped";
  is_veg: boolean;
  notes: string | null;
}

export interface LeftoverItem {
  id: string;
  dish_name: string;
  portions: number;
  cooked_date: string;
  expires_on: string | null;
  is_veg: boolean;
  storage: "fridge" | "freezer";
  status: "available" | "reserved" | "consumed" | "discarded";
  notes: string | null;
}

export interface PantryItem {
  id: string;
  item_name: string;
  category: string;
  quantity: string | null;
  stock_status: "confirmed" | "low" | "out" | "unconfirmed";
  last_confirmed_at: string;
  notes: string | null;
}

export interface RecipeItem {
  id: string;
  name: string;
  meal_types: string[];
  is_veg: boolean;
  ingredients: Array<{ name: string; qty?: string; optional?: boolean }>;
  tags: string[];
  prep_time_mins: number | null;
  default_servings: number;
  notes: string | null;
  active: boolean;
}

export interface GroceryItem {
  id: string;
  item_name: string;
  quantity: string | null;
  category: string;
  needed_by: string | null;
  status: "needed" | "ordered" | "delivered" | "cancelled";
  linked_meal_date: string | null;
  notes: string | null;
}
