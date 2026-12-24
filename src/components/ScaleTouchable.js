import React, { useRef } from 'react';
import { Animated, Pressable } from 'react-native';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export default function ScaleTouchable({ children, style, onPressIn, onPressOut, ...touchableProps }) {
  const scale = useRef(new Animated.Value(1)).current;

  const animateScale = (toValue) => {
    Animated.spring(scale, {
      toValue,
      speed: 32,
      bounciness: 5,
      useNativeDriver: true,
    }).start();
  };

  return (
    <AnimatedPressable
      {...touchableProps}
      style={[style, { transform: [{ scale }] }]}
      accessibilityRole={touchableProps.accessibilityRole || 'button'}
      onPressIn={(event) => {
        animateScale(0.94);
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        animateScale(1);
        onPressOut?.(event);
      }}
    >
      {children}
    </AnimatedPressable>
  );
}
