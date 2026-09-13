import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, Linking } from 'react-native';
import { colors } from '../theme';
import { checkMinVersion, wasRecommendedSeen, markRecommendedSeen } from '../lib/minVersion';

/**
 * Banner NO bloqueante: hay una versión recomendada más nueva.
 * Se muestra UNA VEZ POR VERSIÓN (no en cada apertura): al mostrarlo, marca
 * el recommended_build como visto. Dismissable.
 *
 * Web: checkMinVersion() ya retorna recommended=false, así que no aparece.
 */
export function UpdateRecommendedBanner() {
  const [visible, setVisible] = useState(false);
  const [storeUrl, setStoreUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const status = await checkMinVersion();
      if (cancelled) return;
      // Solo si hay recomendación, no está bloqueado (el gate ya lo cubre) y no se vio esta versión.
      if (status.recommended && !status.blocked) {
        const seen = await wasRecommendedSeen(status.recommendedBuild);
        if (cancelled || seen) return;
        setStoreUrl(status.storeUrl);
        setVisible(true);
        // "Una vez por versión": marcar visto al mostrarlo.
        markRecommendedSeen(status.recommendedBuild);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  if (!visible) return null;

  return (
    <View style={{ backgroundColor: 'rgba(46,123,232,0.08)', borderWidth: 1, borderColor: 'rgba(46,123,232,0.25)', borderRadius: 14, padding: 14, marginBottom: 14 }}>
      <Text style={{ fontFamily: 'Inter', fontWeight: '600', fontSize: 13, color: colors.brandBlue }}>
        Hay una versión nueva de Crescen
      </Text>
      <Text style={{ fontFamily: 'Inter', fontWeight: '400', fontSize: 12, color: colors.textMuted, marginTop: 4 }}>
        Con mejoras y correcciones.
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18, marginTop: 10 }}>
        <Pressable onPress={() => { if (storeUrl) Linking.openURL(storeUrl).catch(() => {}); }} disabled={!storeUrl}>
          <Text style={{ fontFamily: 'Inter', fontWeight: '600', fontSize: 13, color: colors.brandBlue, opacity: storeUrl ? 1 : 0.5 }}>Actualizar</Text>
        </Pressable>
        <Pressable onPress={() => setVisible(false)}>
          <Text style={{ fontFamily: 'Inter', fontWeight: '500', fontSize: 12, color: colors.textFaint }}>Ahora no</Text>
        </Pressable>
      </View>
    </View>
  );
}
