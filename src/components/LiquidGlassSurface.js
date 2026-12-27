import React from 'react';
import { View } from 'react-native';

// Temporary replacement; restore expo-blur and BlurView after Maven Central/EAS downloads stabilize.
export default function LiquidGlassSurface({ children, style, ...viewProps }) {
  return (
    <View
      {...viewProps}
      style={[{ backgroundColor: 'rgba(15,20,25,0.92)' }, style]}
    >
      {children}
    </View>
  );
}
