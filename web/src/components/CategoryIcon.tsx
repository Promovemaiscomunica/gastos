/**
 * Ícones de categoria.
 *
 * O banco guarda o *nome* do ícone (kebab-case, como o lucide nomeia), não o
 * desenho: assim a escolha sobrevive a uma troca de biblioteca, e o servidor
 * não precisa saber o que é um SVG.
 *
 * A lista é curada de propósito. Um seletor com 1800 ícones não é liberdade,
 * é um formulário de busca — e ainda arrastaria a biblioteca inteira para
 * dentro do bundle. Aqui entram os ~60 que cobrem gasto doméstico brasileiro.
 */
import {
  Baby, Banknote, Bed, Bike, BookOpen, Briefcase, Building2, Bus, Camera, Car, Cat, Church,
  Cigarette, CircleDashed, Clapperboard, Coffee, CreditCard, Dog, Droplet, Dumbbell, Film, Flame,
  Fuel, Gamepad2, Gift, GraduationCap, HandCoins, Hammer, Headphones, HeartPulse, House, Landmark,
  Music, PawPrint, PiggyBank, Pill, Plane, Receipt, Repeat, Scale, Scissors, Shapes, Shield, Shirt,
  ShoppingBag, ShoppingCart, Smartphone, Sofa, Sparkles, Stethoscope, Ticket, Tag, TrendingUp,
  TreePalm, Trees, TriangleAlert, Utensils, Wallet, Wifi, Wine, Wrench, Zap,
  type LucideIcon,
} from 'lucide-react';

export const ICONS: Record<string, LucideIcon> = {
  house: House, sofa: Sofa, bed: Bed, droplet: Droplet, zap: Zap, flame: Flame, wifi: Wifi,
  wrench: Wrench, hammer: Hammer,

  car: Car, fuel: Fuel, bus: Bus, bike: Bike, plane: Plane, ticket: Ticket,

  utensils: Utensils, 'shopping-cart': ShoppingCart, coffee: Coffee, wine: Wine,
  'shopping-bag': ShoppingBag,

  'heart-pulse': HeartPulse, stethoscope: Stethoscope, pill: Pill, dumbbell: Dumbbell, baby: Baby,

  clapperboard: Clapperboard, film: Film, music: Music, 'gamepad-2': Gamepad2,
  headphones: Headphones, camera: Camera, 'tree-palm': TreePalm, trees: Trees,

  shirt: Shirt, scissors: Scissors, gift: Gift, sparkles: Sparkles, cat: Cat, dog: Dog,
  'paw-print': PawPrint, church: Church, cigarette: Cigarette,

  'graduation-cap': GraduationCap, 'book-open': BookOpen, briefcase: Briefcase,
  smartphone: Smartphone,

  banknote: Banknote, wallet: Wallet, 'credit-card': CreditCard, 'piggy-bank': PiggyBank,
  landmark: Landmark, 'trending-up': TrendingUp, 'hand-coins': HandCoins, receipt: Receipt,
  scale: Scale, repeat: Repeat, shield: Shield, 'building-2': Building2,

  shapes: Shapes, 'circle-dashed': CircleDashed, 'triangle-alert': TriangleAlert, tag: Tag,
};

/** Grupos do seletor. A ordem é a da lista acima; os rótulos são para o olho. */
export const ICON_GROUPS: [string, string[]][] = [
  ['Casa e contas', ['house', 'sofa', 'bed', 'droplet', 'zap', 'flame', 'wifi', 'wrench', 'hammer']],
  ['Transporte', ['car', 'fuel', 'bus', 'bike', 'plane', 'ticket']],
  ['Comida', ['utensils', 'shopping-cart', 'coffee', 'wine', 'shopping-bag']],
  ['Saúde', ['heart-pulse', 'stethoscope', 'pill', 'dumbbell', 'baby']],
  ['Lazer', ['clapperboard', 'film', 'music', 'gamepad-2', 'headphones', 'camera', 'tree-palm', 'trees']],
  ['Pessoal', ['shirt', 'scissors', 'gift', 'sparkles', 'cat', 'dog', 'paw-print', 'church', 'cigarette']],
  ['Estudo e trabalho', ['graduation-cap', 'book-open', 'briefcase', 'smartphone']],
  ['Dinheiro', ['banknote', 'wallet', 'credit-card', 'piggy-bank', 'landmark', 'trending-up', 'hand-coins', 'receipt', 'scale', 'repeat', 'shield', 'building-2']],
  ['Genéricos', ['tag', 'shapes', 'circle-dashed', 'triangle-alert']],
];

/**
 * Desenha o ícone da categoria. Sem ícone escolhido — ou com um nome que a
 * lista não conhece — cai num quadradinho da cor, que é o que a interface já
 * usava antes de existir ícone.
 */
export function CategoryIcon({
  icon,
  color,
  className = 'size-4',
}: {
  icon?: string | null;
  color?: string | null;
  className?: string;
}) {
  const Icon = icon ? ICONS[icon] : undefined;
  if (!Icon) {
    return (
      <span
        aria-hidden
        className={`${className} shrink-0 rounded-sm`}
        style={{ background: color ?? 'var(--color-ink-3)' }}
      />
    );
  }
  return <Icon aria-hidden className={`${className} shrink-0`} style={{ color: color ?? undefined }} />;
}

/**
 * Paleta.
 *
 * Três luminosidades de treze matizes espaçados no círculo cromático. É uma
 * escala fechada de propósito: cores tiradas a esmo de um seletor livre
 * acabam com dois verdes que ninguém distingue no gráfico. O seletor livre
 * continua ali para quem quiser, mas não é o caminho padrão.
 */
export const PALETTE: string[][] = [
  ['#c92a2a', '#a61e4d', '#862e9c', '#5f3dc4', '#364fc7', '#1864ab', '#0b7285',
   '#087f5b', '#2b8a3e', '#5c940d', '#e67700', '#d9480f', '#495057'],
  ['#e03131', '#c2255c', '#9c36b5', '#6741d9', '#3b5bdb', '#1971c2', '#0c8599',
   '#099268', '#2f9e44', '#74b816', '#f08c00', '#e8590c', '#868e96'],
  ['#ff6b6b', '#f06595', '#cc5de8', '#845ef7', '#5c7cfa', '#339af0', '#22b8cf',
   '#20c997', '#51cf66', '#94d82d', '#fcc419', '#ff922b', '#adb5bd'],
];

/** Cor de uma categoria nova antes de você escolher uma. */
export const DEFAULT_COLOR = '#1971c2';
