import { SymbolView, type SFSymbol } from 'expo-symbols';
import type { StyleProp, ViewStyle } from 'react-native';

type Props = {
  name: SFSymbol;
  size?: number;
  color?: string;
  weight?: 'regular' | 'medium' | 'semibold' | 'bold';
  style?: StyleProp<ViewStyle>;
};

export function Symbol({ name, size = 20, color = '#f5f5f7', weight = 'medium', style }: Props) {
  return <SymbolView name={name} size={size} tintColor={color} weight={weight} style={style} />;
}
