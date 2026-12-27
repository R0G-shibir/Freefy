import React from 'react';
import { ActivityIndicator, Modal, Text, TextInput, View } from 'react-native';
import ScaleTouchable from './ScaleTouchable';
import LiquidGlassSurface from './LiquidGlassSurface';
import styles from '../theme/liquidGlassStyles';

export default function EditMetadataModal({
  visible,
  onClose,
  onRequestClose = onClose,
  title,
  setTitle,
  artist,
  setArtist,
  albumName,
  setAlbumName,
  onSave,
  onAutoFill,
  aiLoading,
  aiError,
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onRequestClose}>
      <View style={styles.metaModalBackdrop}>
        <LiquidGlassSurface style={styles.metaModalCard}>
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
          <TextInput
            value={albumName}
            onChangeText={setAlbumName}
            placeholder="Album name"
            placeholderTextColor="rgba(245,247,250,0.38)"
            style={styles.metaInput}
          />
          <ScaleTouchable
            style={[styles.metaAutoFillButton, aiLoading && styles.metaAutoFillButtonDisabled]}
            onPress={onAutoFill}
            disabled={aiLoading}
            accessibilityState={{ busy: aiLoading, disabled: aiLoading }}
          >
            {aiLoading ? <ActivityIndicator size="small" color="#64D2FF" /> : null}
            <Text style={styles.metaAutoFillText}>
              {aiLoading ? 'Finding metadata...' : 'Auto-Fill with AI'}
            </Text>
          </ScaleTouchable>
          {aiError ? <Text style={styles.metaAiError}>{aiError}</Text> : null}
          <View style={styles.metaModalActions}>
            <ScaleTouchable style={styles.metaCancelButton} onPress={onClose}>
              <Text style={styles.metaCancelText}>Cancel</Text>
            </ScaleTouchable>
            <ScaleTouchable style={styles.metaSaveButton} onPress={onSave}>
              <Text style={styles.metaSaveText}>Save</Text>
            </ScaleTouchable>
          </View>
        </LiquidGlassSurface>
      </View>
    </Modal>
  );
}
