export interface MotionPlan {
  scenes: { title: string; image?: string }[];
  portrait: boolean;
  theme: 'dawn' | 'mint' | 'night';
  seconds: number;
}
export function renderMotion(plan: MotionPlan): Promise<{type:string; arrayBuffer():Promise<ArrayBuffer>}>;
