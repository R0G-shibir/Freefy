import React from 'react';
import { Modal, Text, TextInput, View } from 'react-native';
import { BlurView } from 'expo-blur';
import ScaleTouchable from './ScaleTouchable';
import styles from '../theme/liquidGlassStyles';

export default function EditMetadataModal({
  visible,
  onClose,
  onRequestClose = onClose,
  title,
  setTitle,
  artist,
  setArtist,
  onSave,
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onRequestClose}>
      <View style={styles.metaModalBackdrop}>
        <BlurView tint="dark" intensity={60} style={styles.metaModalCard}>
          <Text style={styles.metaModalTitle}>Edit Track Details</Text>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="Song title"
            placeholderTextColor="rgba(245,247,250,0.38)"
            style={styles.metaInput}
          />
          <TextInput
            value={artist}
            onChangeText={setArtist}
            placeholder="Artist name"
            placeholderTextColor="rgba(245,247,250,0.38)"
            style={styles.metaInput}
          />
          <View style={styles.metaModalActions}>
            <ScaleTouchable style={styles.metaCancelButton} onPress={onClose}>
              <Text style={styles.metaCancelText}>Cancel</Text>
            </ScaleTouchable>
            <ScaleTouchable style={styles.metaSaveButton} onPress={onSave}>
              <Text style={styles.metaSaveText}>Save</Text>
            </ScaleTouchable>
          </View>
        </BlurView>
      </View>
    </Modal>
  );
}
