# Heimweg

## Private Familiengruppe

1. Heimweg auf beiden Handys öffnen und auf beiden „Handys verbinden“ antippen. Das funktioniert auch bei unterschiedlichen Netzen und schon gespeicherten Gruppen.
2. Vergleicht gemeinsam die drei Bilder auf den Displays. Nur wenn ihr auf beiden Handys dieselben Motive in derselben Reihenfolge seht, tippt ihr beide auf „Verbinden & Standort teilen“. Erlaubt bei Bedarf den Standortzugriff. Die Karte öffnet sich automatisch.
3. Ab dem nächsten Mal auf beiden Handys im gleichen Browser wie zuvor „Heimweg starten“ antippen. Bei „2 verbunden“ seid ihr zusammen unterwegs.

Die Suche verbindet zeitgleich suchende Geräte auf diesem Server miteinander. Es gibt keine Prüfung von Nähe oder Personen. Dabei kann auch ein fremdes Gerät vorgeschlagen werden. Bei unterschiedlichen Bildern oder wenn ihr die Bilder des anderen Handys nicht kennt, brecht ab. Startet die Suche bei Bedarf gemeinsam erneut. Für die Suche und die Bestätigung habt ihr jeweils 90 Sekunden. Die App muss im Vordergrund bleiben.

Bei „Nur du hier“ prüft zuerst, ob ihr beide „Heimweg starten“ gewählt habt. Falls ihr bisher in verschiedenen Gruppen wart, könnt ihr auch direkt von der Karte aus „Handys verbinden“ wählen. Damit endet die laufende Freigabe. Erst nach beidseitiger Bestätigung beginnt eine neue Freigabe.

### Zusätzliche Handys und gespeicherte Gruppen

„Handys verbinden“ startet eine neue private Gruppe zu zweit. Andere Geräte aus vorherigen Gruppen sind darin nicht enthalten. Unter „Name & Verbindung“ könnt ihr optional einen Spitznamen für den Heimweg eintragen oder zur letzten gespeicherten Gruppe zurückwechseln. Pro Browser bleiben die aktuelle und die unmittelbar vorherige Gruppe gespeichert. Nur die aktive Gruppe wird beim Start verwendet.

Um eine bestehende Gruppe zu erweitern, wählt auf dem zuerst suchenden Handy der ursprünglichen Kopplung „Name & Verbindung“ und dann „Handy zur Gruppe hinzufügen“. Auf dem neuen Handy „Handys verbinden“ antippen. Vergleicht die Bilder und achtet auf den Hinweis zur bestehenden Gruppe. Alle aktiven Mitglieder dieser Gruppe erhalten Standort, Tempo, verfügbaren Akkustand, Sprechfunk und SOS. Die anderen Handys können auch ohne das erste Gerät miteinander kommunizieren.

### Handy wechseln oder verlieren

In einem anderen Browser, nach dem Löschen der Website-Daten oder nach dem Schließen eines privaten Browserfensters kann eine erneute Kopplung nötig sein. „Name & Verbindung“ → „Dieses Handy entkoppeln“ löscht nach Bestätigung alle lokalen Zugänge. Bei Verlust eines Handys verbindet die verbliebenen Geräte in einer neuen Gruppe und wechselt nicht zurück zur alten Gruppe. Die bisherige Gruppe bleibt für ihre anderen Mitglieder bestehen. Eine Fernsperre einzelner Geräte gibt es nicht. Schützt den Zugriff auf eure Handys mit einer Bildschirmsperre.

## Unterwegs

Die Anzeige „2 verbunden“ zählt das eigene Gerät mit. Die App prüft die Verbindung zu jedem Gegenüber alle drei Sekunden durch eine verschlüsselte Anfrage und Antwort. Nach etwa neun bis zwölf Sekunden ohne Antwort verschwindet das Gerät. Beim Wechsel in den Hintergrund pausiert die Teilnahme. Bei Rückkehr in die geöffnete App verbindet sie sich automatisch wieder. „Freigabe beenden“ verlässt die Gruppe. Ein erneuter Beitritt erfordert wieder einen Tipp.

Beim SOS zählt die App die Empfangsmeldungen aller zum Sendezeitpunkt verbundenen Geräte. „Persönlich bestätigt“ führt diejenigen auf, die den Alarm mit der Taste bestätigt haben. Eine Bestätigung stoppt nur den Alarm auf dem jeweiligen Handy. Wer später beitritt, erhält keine früheren Alarme.

Auf allen Handys die App im Vordergrund lassen, GPS erlauben und den Medienton einschalten. Bei Netzverlust kann der Alarm ausbleiben. Es gibt keine Hintergrundzustellung, keinen automatischen erneuten Versand und keinen Anruf bei Rettungsdiensten. GPS und daraus geschätztes Tempo können ungenau sein. Nach 20 Sekunden ohne aktuelle Messung verschwindet die Markierung. OpenStreetMap erhält die IP-Adresse und die abgerufenen Kartenausschnitte.

## Betrieb

Node.js 22 oder neuer. Im Projektordner `npm ci` und `npm start` ausführen. Einen einzelnen Node-Webdienst mit HTTPS und WebSocket-Weiterleitung auf PORT (Standard 3000) verwenden. Der Server verwaltet ausschließlich laufende Verbindungen und kurze Kopplungsvorgänge im Arbeitsspeicher. Ein Serverneustart beendet offene Anfragen. Bereits gekoppelte Browser erkennen ihre Familie weiterhin.

Die Suche läuft unabhängig von den aktiven Gruppen. Sie übermittelt öffentliche Schlüssel, zufällige Herausforderungen und Signaturen. Während der Suche werden keine Namen, Standorte oder Sprachdaten ausgetauscht. Die drei Bilder werden auf beiden Handys aus den beiden öffentlichen Schlüsseln, den frischen Herausforderungen und der Art der Verbindung berechnet. Beide Handys signieren nach dem jeweiligen Antippen genau diesen Vorschlag. Das erste Gerät prüft die zweite Bestätigung vor Ausstellung der Freigabe. Die Karte öffnet sich erst, wenn beide Browser die Speicherung bestätigt haben. Ein Abbruch oder eine Zeitüberschreitung beendet die Suche. Alte Einladungsadressen öffnen nur die Startseite.

Der Browser speichert einen nicht exportierbaren ECDSA-Schlüssel in IndexedDB. Das erste Gerät signiert die Freigabe für den öffentlichen Schlüssel des neuen Geräts. Beim Verbindungsaufbau prüft der Server die Freigabe und eine Signatur über eine frische Zufallszahl, die Familie und den temporären ECDH-Schlüssel. Für jede Familie gibt es eine getrennte Teilnehmerliste. Auch die Browser prüfen die Signaturen vor dem Schlüsselaustausch. Nachrichten einschließlich Sprachnachrichten werden für jedes Gerät mit AES-GCM verschlüsselt. Der Server speichert weder einen Standortverlauf noch Sprachaufnahmen. Zugang zu einem entsperrten Gerät oder eine manipulierte App können diese Schutzmaßnahmen beeinträchtigen.

## SOS-Ton

Beim Starten, Beitreten oder Wiederverbinden spielt die App keinen Ton ab. Der Tontest ist freiwillig. Bei einem eingehenden SOS spielt die App den Radarton mit voller App-Lautstärke bis zur Bestätigung ab. Auf unterstützten Geräten vibriert das Handy zusätzlich alle drei Sekunden. Blockiert der Browser die Wiedergabe oder bleibt sie hängen, versucht die App denselben Ton über Web Audio abzuspielen. Scheitert auch das, erscheint im SOS-Fenster eine Taste zum erneuten Starten. Die Person, die SOS gesendet hat, erhält bei aktiver Verbindung einen Hinweis.

Unter „Tonausgabe“ kannst du den Ausgang wählen, falls dein Browser das unterstützt. Die App kann weder die Medienlautstärke des Handys ändern noch die Tonausgabe über den Lautsprecher erzwingen. Auch bei laufender Wiedergabe kann der Ton unhörbar bleiben, etwa bei Medienlautstärke null, angeschlossenen Kopfhörern oder Bluetooth-Ausgabe.

## Anruf simulieren

Auf der Startseite und während der Standortfreigabe kannst du „Anruf simulieren“ antippen. Halte die App im Vordergrund und das Handy entsperrt. Nach sieben Sekunden klingelt dein Handy und zeigt „Zuhause“ als Anrufer an. Während des Countdowns kannst du abbrechen. Danach kannst du ablehnen oder annehmen. Nach dem Annehmen läuft die Gesprächsdauer, bis du auflegst. Ohne Antwort endet das Klingeln nach 30 Sekunden.

Die Simulation läuft nur auf deinem Handy. Sie baut keine Telefonverbindung auf, greift nicht auf das Mikrofon zu und pausiert das Walkie-Talkie ab dem Klingeln. Der Standort wird während einer aktiven Freigabe weiter geteilt. Ein echtes SOS beendet die Simulation sofort. Wenn du die App verlässt, endet die Simulation ebenfalls.

## Nachtansicht und SOS-Licht

Die Oberfläche und die Karte sind dauerhaft dunkel. Die Standortmarkierungen behalten ihre Farben.

Mit „SOS-Licht testen“ kannst du die rückseitige LED für drei Sekunden einschalten. Der Test sendet keinen Alarm. Der Browser kann eine Kamerafreigabe anfordern. Die App verwendet nur die Lichtsteuerung der Rückkamera. Sie speichert oder überträgt keine Bilder.

Wenn du SOS auslöst, versucht dein eigenes Handy zusätzlich zum Versand des Alarms, das Kameralicht für 60 Sekunden einzuschalten. Über „Licht ausschalten“ kannst du es vorher beenden. Auch beim Verlassen der App oder Beenden der Freigabe wird die Kamera freigegeben. Ein eingehender Alarm aktiviert keine Kamera. Die Unterstützung hängt von Gerät, Browser und Berechtigung ab. Ohne Verbindung kann das Licht lokal funktionieren, während der Alarm das andere Handy nicht erreicht. Prüfe deshalb immer die Empfangsbestätigung.

## Bildschirm und Akku

Die App beim Teilen im Vordergrund lassen und den Bildschirm nicht sperren. Unterstützte Browser übermitteln den Akkustand und den Ladestatus beim Verbinden und danach bei Änderungen über dieselbe verschlüsselte Verbindung. Fehlt diese Browserfunktion, etwa auf iPhones, kannst du über „Akku angeben“ freiwillig einen Prozentwert für die Sitzung teilen. Die Uhrzeit neben „Manuell“ zeigt, wann der Wert eingegeben wurde. Antippen zum Aktualisieren oder Löschen. Die App speichert keine Akkudaten über den Heimweg hinaus.

## Sprachnachrichten

Öffnet Heimweg auf beiden Handys im Vordergrund. Auf dem sendenden Handy einmal „Sprachnachricht aufnehmen“ antippen und bei Bedarf den Mikrofonzugriff erlauben. Wenn „Aufnahme läuft“ zu sehen ist, sprechen und danach „Senden“ wählen. „Verwerfen“ löscht die Aufnahme vor dem Versand. Nach 30 Sekunden hält die Aufnahme automatisch an und wartet auf die Entscheidung. SOS, Wechsel in den Hintergrund und das Ende der Verbindung brechen eine laufende Aufnahme ab.

Die Nachricht geht verschlüsselt an die zu Beginn der Aufnahme verbundenen Handys. Dazu muss die Live-Wiedergabe auf den Empfängern nicht aktiv sein. Die empfangende App bietet „Anhören“ an, sobald sie alle Teile zusammengesetzt hat. „Sprachnachricht angekommen“ bestätigt den Empfang der ganzen Nachricht. Ob sie angehört wurde, bleibt privat. Die jeweils letzte Nachricht ist bis zu zwei Minuten lang im Arbeitsspeicher verfügbar. Eine neue Nachricht ersetzt die vorherige. Bei Verbindungsende löscht die App die Nachricht. Es gibt keine Offline-Zustellung.

Die Aufnahme erfolgt mit MediaRecorder. Das sendende Gerät wandelt den Ton lokal in Mono-PCM mit 16 kHz um. Die App verschlüsselt die einzelnen Teile für jeden Empfänger und nutzt die bestehende WebSocket-Verbindung. Dadurch kann zum Beispiel Safari eine in Android Chrome aufgenommene Nachricht auch bei unterschiedlichen Aufnahmeformaten abspielen.

## Walkie-Talkie

Wenn „Mikrofon freigeben“ erscheint, die Taste einmal antippen und die Berechtigung erteilen. Dabei wird der Zugriff kurz geprüft und der Mikrofonstream sofort beendet. Anschließend die Taste „Zum Sprechen halten“ gedrückt halten. Bei Browsern ohne Berechtigungsabfrage vorab kann der erste Tastendruck die Freigabe anfordern. Danach erneut halten. Sobald „Du sprichst …“ erscheint, wird der Ton live übertragen. Loslassen, Verlassen der App, Verbindungsabbruch und SOS beenden die Aufnahme. Nach spätestens 60 Sekunden muss die Taste erneut gedrückt werden. Das Zuhören benötigt keine Mikrofonfreigabe.

Auf Android Heimweg direkt in Chrome öffnen. Bei einer Sperre die Mikrofonberechtigung der Website in Chrome und die Android-Berechtigung unter Einstellungen → Apps → Chrome → Berechtigungen → Mikrofon prüfen. Auch der systemweite Mikrofonzugriff in den Schnelleinstellungen muss eingeschaltet sein.

Alle brauchen eine aktuelle App-Version und eine aktive Internetverbindung. Die Übertragung verwendet Web Audio und verschlüsselte WebSocket-Pakete mit 24 ms Mono-Ton pro Paket. Falls AudioWorklet ausfällt, versucht die App die Aufnahme über ScriptProcessorNode. Live-Ton wird nicht aufgezeichnet. Ein schlechter Empfang kann Ton verzögern oder ausfallen lassen. „Sprachton angekommen“ nennt das erste Gerät, das mindestens ein Paket mit hörbarem Signal empfangen, entschlüsselt und zur Wiedergabe eingeplant hat. Ob die Person dich gehört hat, kann die App nicht prüfen.

## Test

Mit `npm test` die Prüfung der Gerätefreigaben ohne laufenden Server ausführen. Die Browsertests laufen mit Python, Playwright und Chromium unter `/usr/bin/chromium`. Einen separaten lokalen Server mit `npm start` starten und in einem zweiten Terminal `python test.py` ausführen. Bei einem abweichenden Port in beiden Terminals dasselbe PORT setzen.

Die Tests verwenden vier getrennte Browserprofile in zwei Familien mit simulierten Positionen, Mikrofon und Kameralicht. Sie prüfen unter anderem Freigabe und Ablehnung, die Trennung der Familien, Wiedererkennung, Mikrofonberechtigungen, einseitigen Nachrichtenverlust, automatischen Wiederbeitritt, Sprechfunk, Aufnehmen und Verwerfen einer Sprachnachricht, Versand bei pausiertem Live-Ton, Wiedergabe und SOS-Empfang mit unabhängigen Bestätigungen. Testalarme ausschließlich an einem isolierten lokalen Server auslösen.
