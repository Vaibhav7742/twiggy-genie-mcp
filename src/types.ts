import { z } from "zod";

export const DietSchema = z.enum(["veg", "jain", "eggetarian", "nonveg"]);
export type Diet = z.infer<typeof DietSchema>;

export const VegTypeSchema = z.enum(["veg", "egg", "nonveg"]);
export type VegType = z.infer<typeof VegTypeSchema>;

export const OrderStatusSchema = z.enum([
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
]);
export type OrderStatus = z.infer<typeof OrderStatusSchema>;

export const ORDER_LIFECYCLE: OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  budget: number;
  is_eval: boolean;
  created_at: string;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  raw_description?: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface CartItem {
  dish_id: string;
  name: string;
  restaurant_id: string;
  restaurant_name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
}

export interface CartSummary {
  user_id: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  restaurant_is_open: boolean | null;
  items: CartItem[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number | null;
  distance_km: number | null;
  requires_high_value_confirm: boolean;
  within_budget: boolean;
  budget: number;
}

export interface OrderEvent {
  id: number;
  order_id: string;
  status: OrderStatus;
  message: string;
  created_at: string;
}

export interface OrderRecord {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  delivery_address: string;
  city: string;
  eta_minutes: number;
  confirmation_id: string;
  created_at: string;
  updated_at: string;
  events: OrderEvent[];
}

export const EvalTokenInputSchema = z.object({
  diet: z.string().default("veg"),
  allergens: z.array(z.string()).default([]),
  city: z.string().optional().default("Bengaluru"),
  budget: z.number().finite().positive().max(100000).optional().default(500),
  address: z.string().optional(),
  name: z.string().optional(),
});

export const StrongPasswordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(128, "Password must be at most 128 characters")
  .regex(/[A-Z]/, "Password must include an uppercase letter")
  .regex(/[a-z]/, "Password must include a lowercase letter")
  .regex(/\d/, "Password must include a number")
  .regex(/[^A-Za-z0-9]/, "Password must include a symbol");

export const SignupInputSchema = z.object({
  email: z.string().email(),
  password: StrongPasswordSchema,
  name: z.string().min(1).max(80),
  city: z.string().default("Bengaluru"),
  address: z.string().min(3).max(240).optional(),
  diet: z.string().default("veg"),
  allergens: z.array(z.string()).default([]),
  budget: z.number().finite().positive().max(100000).default(500),
});

export const LoginInputSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const ChangePasswordInputSchema = z.object({
  current_password: z.string().min(1, "Current password is required"),
  new_password: StrongPasswordSchema,
});

export const ProfileUpdateSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  city: z.string().optional(),
  address: z.string().min(3).max(240).optional(),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
  diet: z.string().optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().finite().positive().max(100000).optional(),
});
